import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { MOCK_USERS } from '../constants';
import { FileText, Search, Download, Filter, X, Calendar, Plane, Anchor, Droplet, Fuel, Truck, Sailboat, AlertTriangle, Gauge, Printer, Pencil, Share2, Ship, History, HelpCircle, ArrowLeftRight } from 'lucide-react';
import { Logo } from './Logo';
import { ManualTimeInput } from './ManualTimeInput';
import { useSlidingPill } from '../hooks/useSlidingPill';
import { useOperationalData } from '../context/OperationalDataContext';
import { useFinanceData } from '../context/FinanceDataContext';
import { FlightLog, User, UserRole, EquipmentType, cleanRemarks } from '../types';
import { supabaseService } from '../services/supabaseService';
import { supabase } from '../supabase';
import { checkDuplicateTicketAcrossJetA1 } from '../services/ticketValidation';
import { openPrintInvoice, shareInvoice } from '../services/invoicePdfService';
import { serverTimeService } from '../services/serverTimeService';
import {
  isInternalMaclFlightLog,
  flightLogToInternalSale,
  fetchInternalSales,
  internalSaleToFlightLog,
  formatFuelTypeLabel,
} from '../services/internalSalesService';
import {
  getMarineDischargeRecords,
  MARINE_DISCHARGE_UPDATED_EVENT,
  NormalizedMarineDischarge
} from '../utils/marineDischarges';
import {
  parseArchiveQuery,
  matchesArchiveRecord,
  getHighlightSegments,
  extractDisplayTokens
} from '../services/searchEngine';

const HighlightMatch: React.FC<{ text?: string | number | null; tokens: string[] }> = ({ text, tokens }) => {
  const str = text == null ? '' : String(text);
  if (!str || !tokens || tokens.length === 0) return <>{str}</>;
  const segments = getHighlightSegments(str, tokens);
  if (segments.length === 1 && !segments[0].match) return <>{str}</>;
  return (
    <>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark
            key={idx}
            className="bg-primary/25 text-on-surface rounded px-0.5 font-extrabold"
          >
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{seg.text}</React.Fragment>
        )
      )}
    </>
  );
};

const parseGroundLog = (log: FlightLog) => {
  const parts = (log.flightNumber || '').split('-');
  const station = parts[1] || 'LFS';
  const fuelType = parts[2] || 'DIESEL';
  
  const remarks = log.remarks || '';
  const accountMatch = remarks.match(/On account of:\s*([^,)]+)/i);
  const paymentMatch = remarks.match(/Payment:\s*([^,)]+)/i);
  const receivedMatch = remarks.match(/Received by:\s*([^,)]+)/i);
  const equipMatch = remarks.match(/Equipment:\s*([^,)]+)/i);
  
  return {
    station: station === 'LFS' ? 'Landside (LFS)' : 'Airside (AFS)',
    fuelType: fuelType,
    account: accountMatch ? accountMatch[1].trim() : 'N/A',
    paymentMode: paymentMatch ? paymentMatch[1].trim() : 'Credit',
    receivedBy: receivedMatch ? receivedMatch[1].trim() : 'N/A',
    equipmentName: equipMatch ? equipMatch[1].trim() : 'N/A',
  };
};

const parseMarineLog = (log: FlightLog) => {
  const opName = log.operatorName && log.operatorName !== 'N/A' ? log.operatorName : '';
  const flightVessel = (log.flightNumber || '').replace(/^VESSEL-/i, '');
  const vesselName = opName || (flightVessel && flightVessel !== 'N/A' ? flightVessel : 'N/A');
  const remarks = log.remarks || '';
  const supervisorMatch = remarks.match(/Supervised by\s+([^)]+)/i);
  return {
    vesselName,
    supervisor: supervisorMatch ? supervisorMatch[1].trim() : 'N/A'
  };
};

interface LogHistoryProps {
  user?: User;
}

const formatOperationalDate = (rawDate?: string): string => {
  if (!rawDate) return 'PENDING';
  try {
    const str = String(rawDate).trim();
    const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    if (match) {
      const y = match[1].slice(-2);
      const m = parseInt(match[2], 10) - 1;
      const d = parseInt(match[3], 10);
      const mStr = months[m] || 'Jan';
      return `${String(d).padStart(2, '0')}-${mStr}-${y}`;
    }
    const d = new Date(rawDate);
    if (!isNaN(d.getTime())) {
      const day = String(d.getDate()).padStart(2, '0');
      const month = months[d.getMonth()];
      const year = String(d.getFullYear()).slice(-2);
      return `${day}-${month}-${year}`;
    }
  } catch {}
  return rawDate;
};

export const LogHistory: React.FC<LogHistoryProps> = ({ user }) => {
  const { staff, equipment, flightJobs, rawFlightJobs, updateFlightJob, deleteFlightLogEntry, flightLogs, fillingStationLogs = [], bridgingLogs = [], updateFlightLog, refreshData, shipments = [] } = useOperationalData();
  const { rollbackFlightDeduction, updateFlightDeduction } = useFinanceData();
  const activeOperators = (staff || []).filter(s => [UserRole.DEPOT_OPERATOR, UserRole.ITP_OPERATOR, UserRole.ITP_SUPERVISOR].includes(s.role));
  const activeOfficers = (staff || []).filter(s => [UserRole.DEPOT_MANAGER, UserRole.ITP_MANAGER, UserRole.ADMIN].includes(s.role));
  const [logs, setLogs] = useState<FlightLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState<string>(() => {
    try {
      const initial = localStorage.getItem('fms_log_history_initial_search');
      if (initial) {
        localStorage.removeItem('fms_log_history_initial_search');
        return initial;
      }
    } catch {}
    return '';
  });
  const [showSearchHelp, setShowSearchHelp] = useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const staffNameLookup = useMemo(() => {
    const dir = staff && staff.length > 0 ? staff : MOCK_USERS;
    const map = new Map<string, string>();
    dir.forEach(u => {
      if (u.id) map.set(u.id.toLowerCase(), u.name);
      if ((u as any).employeeId) map.set(String((u as any).employeeId).toLowerCase(), u.name);
    });
    return (id?: string) => {
      if (!id) return '';
      return map.get(String(id).toLowerCase()) || '';
    };
  }, [staff]);

  const parsedQuery = useMemo(
    () => parseArchiveQuery(searchTerm, serverTimeService.getServerDate()),
    [searchTerm]
  );

  const highlightTokens = useMemo(
    () => extractDisplayTokens(parsedQuery),
    [parsedQuery]
  );

  // Listen for deep-link navigation events from Global Search & Ask Assistant
  useEffect(() => {
    const handleDeepLink = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      if (detail.tab) setSelectedLogType(detail.tab);
      if (typeof detail.search === 'string') setSearchTerm(detail.search);
    };
    window.addEventListener('fms-open-log-history', handleDeepLink);
    return () => window.removeEventListener('fms-open-log-history', handleDeepLink);
  }, []);

  // Keyboard shortcut: "/" focuses archive search when no input is focused
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return;
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape' && showSearchHelp) {
        setShowSearchHelp(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSearchHelp]);
  
  const [showFilters, setShowFilters] = useState(false);
  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');
  const [filterFlightCategory, setFilterFlightCategory] = useState('ALL');
  const [filterFuelType, setFilterFuelType] = useState('ALL');
  const [filterEquipment, setFilterEquipment] = useState('ALL');
  const [filterStation, setFilterStation] = useState('ALL');
  const [totalizerEquipment, setTotalizerEquipment] = useState<string>('ALL');
  const [totalizerSortField, setTotalizerSortField] = useState<'meterOpen' | 'meterClose'>('meterOpen');
  const [totalizerSortOrder, setTotalizerSortOrder] = useState<'asc' | 'desc'>('desc');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [archiveSortField, setArchiveSortField] = useState<'date' | 'ticket'>('date');
  const [archiveSortOrder, setArchiveSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selectedLogType, setSelectedLogType] = useState<string>(() => {
    const defaultTab = localStorage.getItem('fms_log_history_default_tab');
    if (defaultTab) {
      localStorage.removeItem('fms_log_history_default_tab');
      return defaultTab;
    }
    return 'FLIGHT';
  });
  const tabPill = useSlidingPill(selectedLogType);
  const [expandedShipmentId, setExpandedShipmentId] = useState<string | null>(null);
  const [marineDischarges, setMarineDischarges] = useState<NormalizedMarineDischarge[]>(() => getMarineDischargeRecords());

  useEffect(() => {
    const syncDischarges = () => setMarineDischarges(getMarineDischargeRecords());
    syncDischarges();
    window.addEventListener(MARINE_DISCHARGE_UPDATED_EVENT, syncDischarges);
    window.addEventListener('storage', syncDischarges);
    return () => {
      window.removeEventListener(MARINE_DISCHARGE_UPDATED_EVENT, syncDischarges);
      window.removeEventListener('storage', syncDischarges);
    };
  }, []);

  const shipmentArchiveRecords = useMemo(() => {
    const hasQuery = searchTerm.trim().length > 0;
    return marineDischarges
      .filter(r => {
        if (filterStartDate && r.date && r.date < filterStartDate) return false;
        if (filterEndDate && r.date && r.date > filterEndDate) return false;
        if (hasQuery) {
          return matchesArchiveRecord(r, parsedQuery, { staffNameLookup, tab: 'SHIPMENTS' }).matched;
        }
        return true;
      })
      .sort((a, b) => archiveSortOrder === 'asc' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
  }, [marineDischarges, searchTerm, parsedQuery, staffNameLookup, filterStartDate, filterEndDate, archiveSortOrder]);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalCount, setTotalCount] = useState(0);
  const [totalVolume, setTotalVolume] = useState(0);

  const [activeTooltip, setActiveTooltip] = useState<string | null>(null);

  // Tooltip auto-clear effect
  useEffect(() => {
    if (activeTooltip) {
      const timer = setTimeout(() => {
        setActiveTooltip(null);
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [activeTooltip]);

  const resolveLogType = (log: FlightLog): string => {
    const num = log.flightNumber || '';
    const category = String((log as any).category || (log as any).flightCategory || (log as any).flight_category || (log as any).route || log.intDom || '').toUpperCase();
    if (log.logType === 'SEAPLANE' || num.startsWith('SEAPLANE') || category === 'SEA' || category.startsWith('SEA')) return 'SEAPLANE';
    if (log.logType === 'FILLING_STATION' || num.startsWith('GROUND-')) return 'FILLING_STATION';
    if (log.logType === 'MARINE' || num.startsWith('VESSEL-')) return 'MARINE';
    if (log.logType === 'BRIDGING' || num.startsWith('LOAD-')) return 'BRIDGING';

    const cust = ((log.co || log.airline || '') as string).toUpperCase();
    if (cust.includes('SEAPLANE')) return 'SEAPLANE';
    if (cust.includes('LOCAL SALES') || cust.includes('OTHERS')) return 'MARINE';

    return 'FLIGHT';
  };

  const getDisplayOperationalDate = (log: FlightLog): string => {
    if (log.operationalDate) {
      return formatOperationalDate(log.operationalDate);
    }
    if (log.timestampStart) {
      return formatOperationalDate(log.timestampStart);
    }
    return 'PENDING';
  };

  const renderSortableHeader = (field: 'date' | 'ticket', label: string, className = '') => {
    const isSorted = archiveSortField === field;
    const isRight = className.includes('text-right');
    return (
      <th 
        onClick={() => {
          if (isSorted) {
            setArchiveSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
          } else {
            setArchiveSortField(field);
            setArchiveSortOrder('desc');
          }
        }}
        className={`py-4 text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider cursor-pointer hover:text-primary transition-colors select-none ${className}`}
      >
        <div className={`flex items-center gap-1.5 ${isRight ? 'justify-end' : ''}`}>
          {label}
          <span className="text-[10px] opacity-60">
            {isSorted ? (archiveSortOrder === 'asc' ? '▲' : '▼') : '↕'}
          </span>
        </div>
      </th>
    );
  };

  const renderTicketCell = (deliveryNumber?: string) => {
    if (!deliveryNumber) return 'N/A';
    if (deliveryNumber.startsWith('MLE-')) {
      return (
        <span className="font-mono text-error">
          <span className="text-sm font-black tracking-normal">{deliveryNumber.substring(4)}</span>
        </span>
      );
    }
    const match = deliveryNumber.match(/^([A-Za-z]+-)?(\d+)(.*)$/);
    if (match) {
      const prefix = match[1] || '';
      const numbers = match[2];
      const suffix = match[3] || '';
      return (
        <span className="font-mono text-error">
          {prefix && prefix.replace('-', '') !== 'MLE' && (
            <span className="text-[11px] font-black opacity-60 tracking-widest">{prefix}</span>
          )}
          <span className="text-sm font-black tracking-normal">{numbers}</span>
          {suffix && <span className="text-[11px] font-black opacity-60 tracking-widest">{suffix}</span>}
        </span>
      );
    }
    return <span className="text-sm font-black font-mono text-error tracking-normal">{deliveryNumber}</span>;
  };

  const [editingLog, setEditingLog] = useState<FlightLog | null>(null);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [editForm, setEditForm] = useState({
    flightNumber: '',
    aircraftReg: '',
    aircraftType: '',
    stand: '',
    deliveryNumber: '',
    volume: 0,
    meterOpen: 0,
    meterClose: 0,
    remarks: '',
    date: '',
    std: '',
    tobt: '',
    frtAirline: '',
    frtAocc: '',
    frtFor: '',
    timeArrived: '',
    timePosition: '',
    timeStart: '',
    timeInitialEnd: '',
    timeFinalStart: '',
    timeFinalEnd: '',
    timeClearance: '',
    timeEnd: '',
    isDomestic: false,
    intDom: '',

    // Seaplane specific
    seaplaneOperator: 'TMA',
    seaplanePumpId: '',
    seaplaneCo: '',

    // Marine specific
    marineVesselName: '',
    marineRefuellerId: '',
    marineSupervisor: '',
    marineOperatorId: '',
    marineVisualCheck: true,
    marineWaterCheck: true,

    // Filling Station specific
    fillingStation: 'LFS',
    fillingFuelType: 'Diesel',
    fillingVehicleReg: '',
    fillingDriverName: '',
    fillingPaymentMode: 'Credit',
    fillingReceivedBy: '',
    fillingEquipmentName: '',

    // Bridging specific
    bridgingSourceTankId: '',
    bridgingVehicleId: '',
    bridgingVisualCheck: true,
    bridgingCwdCheck: true,
    bridgingDensity: 0,
    bridgingTemperature: 0,
    bridgingOperatorId: '',
    bridgingSupervisor: ''
  });
  const [saving, setSaving] = useState(false);

  const canEditLog = (log: FlightLog): boolean => {
    if (!user) return false;
    if (user.role === UserRole.ADMIN) return true;
    
    const type = resolveLogType(log);
    if (type === 'FLIGHT') {
      return user.role === UserRole.ITP_MANAGER;
    }
    if (type === 'SEAPLANE' || type === 'MARINE' || type === 'FILLING_STATION' || type === 'BRIDGING') {
      return user.role === UserRole.DEPOT_MANAGER;
    }
    return false;
  };

  const getLocalDatePart = (isoString?: string) => {
    if (!isoString) return '';
    try {
      const date = new Date(isoString);
      if (isNaN(date.getTime())) return '';
      return date.toLocaleDateString('en-CA'); // YYYY-MM-DD
    } catch {
      return '';
    }
  };

  const getLocalTimePart = (isoString?: string) => {
    if (!isoString) return '';
    try {
      const date = new Date(isoString);
      if (isNaN(date.getTime())) {
        if (isoString.includes(':')) {
          const parts = isoString.split(':');
          return `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}`;
        }
        return '';
      }
      const pad = (n: number) => n.toString().padStart(2, '0');
      return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    } catch {
      return '';
    }
  };

  const combineDateAndTime = (dateStr: string, timeStr: string) => {
    if (!dateStr || !timeStr) return '';
    try {
      const [year, month, day] = dateStr.split('-').map(Number);
      const [hours, minutes] = timeStr.split(':').map(Number);
      const date = new Date(year, month - 1, day, hours, minutes);
      return date.toISOString();
    } catch {
      return '';
    }
  };

  const formatTime = (isoString?: string) => {
    if (!isoString) return '--:--:--';
    try {
      const date = new Date(isoString);
      if (isNaN(date.getTime())) {
        if (isoString.includes(':')) return isoString;
        return '--:--:--';
      }
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    } catch {
      return isoString || '--:--:--';
    }
  };

  const fetchLogs = async () => {
    try {
      setLoading(true);
      const activeSearch = searchTerm.trim();
      const qParsed = parseArchiveQuery(activeSearch, serverTimeService.getServerDate());
      const effectiveStartDate = filterStartDate || qParsed.extractedStartDate || '';
      const effectiveEndDate = filterEndDate || qParsed.extractedEndDate || '';
      const effectiveCategory = filterFlightCategory !== 'ALL'
        ? filterFlightCategory
        : (qParsed.extractedCategory || 'ALL');
      const effectiveEquipment = selectedLogType === 'TOTALIZER_READINGS'
        ? totalizerEquipment
        : (selectedLogType === 'BRIDGING'
          ? (filterEquipment !== 'ALL' ? filterEquipment : qParsed.extractedEquipment)
          : undefined);

      const filters = {
        startDate: effectiveStartDate,
        endDate: effectiveEndDate,
        searchTerm: activeSearch,
        logType: selectedLogType,
        flightCategory: effectiveCategory,
        equipmentId: effectiveEquipment,
        page: currentPage,
        limit: pageSize,
        sortField: selectedLogType === 'TOTALIZER_READINGS' ? totalizerSortField : archiveSortField,
        sortOrder: selectedLogType === 'TOTALIZER_READINGS' ? totalizerSortOrder : archiveSortOrder
      };

      const mapBridgingRow = (blog: any): FlightLog => ({
        id: blog.id,
        flightNumber: `LOAD-${blog.vehicleId}`,
        aircraftReg: blog.sourceTankId,
        aircraftType: 'REFUELLER LOADING',
        stand: 'DEPOT',
        operatorId: blog.operatorId,
        vehicleId: blog.vehicleId,
        status: 'COMPLETED',
        deliveryNumber: blog.id,
        operationalDate: blog.date,
        logType: 'BRIDGING' as any,
        timestampStart: blog.startTime ? combineDateAndTime(blog.date || '', blog.startTime) : undefined,
        timestampFinalEnd: blog.endTime ? combineDateAndTime(blog.date || '', blog.endTime) : undefined,
        volume: blog.volume,
        remarks: `QC Visual: ${blog.visualCheckPassed ? 'PASS' : 'FAIL'}, CWD: ${blog.cwdCheckPassed ? 'PASS' : 'FAIL'}` + (blog.density ? `, Density: ${blog.density}` : '') + (blog.temperature ? `, Temp: ${blog.temperature}` : ''),
        visualCheckPassed: blog.visualCheckPassed,
        cwdCheckPassed: blog.cwdCheckPassed,
        density: blog.density,
        temperature: blog.temperature,
        co: blog.co
      } as any);

      const dedupeLogs = (arr: FlightLog[]): FlightLog[] => {
        const seen = new Map<string, FlightLog>();
        for (const item of arr) {
          if (!item) continue;
          const key = item.id || `${item.deliveryNumber || ''}_${item.flightNumber || ''}_${item.operationalDate || ''}`;
          if (!seen.has(key)) seen.set(key, item);
        }
        return Array.from(seen.values());
      };

      const applyLocalTabFilter = (list: FlightLog[]): FlightLog[] => {
        if (selectedLogType === 'TOTALIZER_READINGS') {
          return list.filter(log => {
            if (!log || !log.vehicleId) return false;
            const veh = log.vehicleId.toUpperCase();
            if (veh === 'N/A' || veh.includes('SCADA') || veh.startsWith('PUMP') || veh.includes('/')) return false;
            if (log.meterOpen === undefined || log.meterOpen === null || isNaN(log.meterOpen)) return false;
            return veh.startsWith('RF') || veh.startsWith('HD');
          });
        }
        if (selectedLogType === 'FILLING_STATION' || selectedLogType === 'BRIDGING') {
          return list;
        }
        return list.filter(log => resolveLogType(log) === selectedLogType);
      };

      const sortClientLogs = (list: FlightLog[]): FlightLog[] => {
        return [...list].sort((a, b) => {
          if (selectedLogType === 'TOTALIZER_READINGS') {
            const av = totalizerSortField === 'meterClose' ? (a.meterClose ?? (a.meterOpen || 0) + (a.volume || 0)) : (a.meterOpen || 0);
            const bv = totalizerSortField === 'meterClose' ? (b.meterClose ?? (b.meterOpen || 0) + (b.volume || 0)) : (b.meterOpen || 0);
            return totalizerSortOrder === 'asc' ? av - bv : bv - av;
          }
          if (archiveSortField === 'ticket') {
            const aNum = parseInt((a.deliveryNumber || '').replace(/\D/g, ''), 10) || 0;
            const bNum = parseInt((b.deliveryNumber || '').replace(/\D/g, ''), 10) || 0;
            return archiveSortOrder === 'asc' ? aNum - bNum : bNum - aNum;
          }
          const aDateStr = a.operationalDate || (a.timestampStart ? a.timestampStart.split('T')[0] : '');
          const bDateStr = b.operationalDate || (b.timestampStart ? b.timestampStart.split('T')[0] : '');
          const aTime = aDateStr ? new Date(aDateStr).getTime() : 0;
          const bTime = bDateStr ? new Date(bDateStr).getTime() : 0;
          if (aTime !== bTime) return archiveSortOrder === 'asc' ? aTime - bTime : bTime - aTime;
          const aSec = a.timestampStart ? new Date(a.timestampStart).getTime() : 0;
          const bSec = b.timestampStart ? new Date(b.timestampStart).getTime() : 0;
          return archiveSortOrder === 'asc' ? aSec - bSec : bSec - aSec;
        });
      };

      let fetchedLogsList: FlightLog[] = [];
      let fetchedTotalCount = 0;
      let fetchedTotalVolume = 0;
      let searchEngineVersion: string | undefined;

      if (selectedLogType === 'FILLING_STATION') {
        const res = await supabaseService.getFillingStationLogs(filters);
        fetchedLogsList = res.logs;
        fetchedTotalCount = res.totalCount;
        fetchedTotalVolume = res.totalVolume;
        searchEngineVersion = res.searchEngineVersion;
      } else if (selectedLogType === 'INTERNAL_SALES') {
        const internalRows = await fetchInternalSales({
          startDate: effectiveStartDate || undefined,
          endDate: effectiveEndDate || undefined,
          contextFlightLogs: flightLogs,
          contextFillingLogs: fillingStationLogs,
        });
        const q = activeSearch.toLowerCase();
        const filteredRows = internalRows.filter(s => {
          if (filterFuelType !== 'ALL' && s.fuelType !== filterFuelType) return false;
          if (!q) return true;
          return [
            s.deliveryNumber,
            s.operationalDate,
            formatOperationalDate(s.operationalDate),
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
            .toLowerCase()
            .includes(q);
        });
        fetchedTotalCount = filteredRows.length;
        fetchedTotalVolume = filteredRows.reduce((sum, s) => sum + (Number(s.volume) || 0), 0);
        const startIdx = (currentPage - 1) * pageSize;
        fetchedLogsList = filteredRows.slice(startIdx, startIdx + pageSize).map(internalSaleToFlightLog);
      } else if (selectedLogType === 'BRIDGING') {
        const res = await supabaseService.getBridgingLogs(filters);
        fetchedLogsList = (res.logs || []).map(mapBridgingRow);
        fetchedTotalCount = res.totalCount;
        fetchedTotalVolume = res.totalVolume;
        searchEngineVersion = res.searchEngineVersion;
      } else {
        const res = await supabaseService.getFlightLogs(filters);
        fetchedLogsList = applyLocalTabFilter(res.logs || []);
        fetchedTotalCount = res.totalCount !== undefined && res.totalCount > 0 ? res.totalCount : fetchedLogsList.length;
        fetchedTotalVolume = res.totalVolume !== undefined && res.totalVolume > 0 ? res.totalVolume : fetchedLogsList.reduce((sum, l) => sum + (l.volume || 0), 0);
        searchEngineVersion = res.searchEngineVersion;
      }

      // Compatibility Bridge: If user searched and backend is not yet on v2 all-column search,
      // perform smart candidate date + wide fetch and apply full all-column client-side search engine
      const needsClientFallback = Boolean(
        selectedLogType !== 'INTERNAL_SALES' &&
        activeSearch &&
        searchEngineVersion !== 'fms-all-col-v2' &&
        (
          fetchedLogsList.length === 0 ||
          qParsed.hasStructuredSyntax ||
          qParsed.dateTokens.length > 0 ||
          qParsed.freeTokens.length > 1 ||
          qParsed.volumeMin !== undefined ||
          qParsed.volumeMax !== undefined
        )
      );

      if (needsClientFallback) {
        const baseFetchFilters = { ...filters, searchTerm: undefined, page: 1, limit: 500 };
        const fetchBatches: Promise<FlightLog[]>[] = [];

        // If query contains yearless dates like "13-dec", fetch exact candidate date windows across recent years
        const yearlessDates = qParsed.dateTokens.flatMap(dt => dt.candidateDates || []);
        if (yearlessDates.length > 0) {
          for (const dIso of yearlessDates.slice(0, 3)) {
            const df = { ...baseFetchFilters, startDate: dIso, endDate: dIso };
            if (selectedLogType === 'FILLING_STATION') {
              fetchBatches.push(supabaseService.getFillingStationLogs(df).then(r => r.logs || []));
            } else if (selectedLogType === 'BRIDGING') {
              fetchBatches.push(supabaseService.getBridgingLogs(df).then(r => (r.logs || []).map(mapBridgingRow)));
            } else {
              fetchBatches.push(supabaseService.getFlightLogs(df).then(r => r.logs || []));
            }
          }
        } else {
          if (selectedLogType === 'FILLING_STATION') {
            fetchBatches.push(supabaseService.getFillingStationLogs(baseFetchFilters).then(r => r.logs || []));
          } else if (selectedLogType === 'BRIDGING') {
            fetchBatches.push(supabaseService.getBridgingLogs(baseFetchFilters).then(r => (r.logs || []).map(mapBridgingRow)));
          } else {
            fetchBatches.push(supabaseService.getFlightLogs(baseFetchFilters).then(r => r.logs || []));
          }
        }

        const batchResults = await Promise.all(fetchBatches);
        const contextPool: FlightLog[] =
          selectedLogType === 'FILLING_STATION'
            ? (fillingStationLogs || [])
            : selectedLogType === 'BRIDGING'
            ? (bridgingLogs || []).map(mapBridgingRow)
            : (flightLogs || []);

        let pool = dedupeLogs([...fetchedLogsList, ...batchResults.flat(), ...contextPool]);
        pool = applyLocalTabFilter(pool);

        // Apply active drawer filters consistently
        if (effectiveStartDate) {
          pool = pool.filter(l => {
            const d = (l.operationalDate || l.timestampStart || '').slice(0, 10);
            return !d || d >= effectiveStartDate;
          });
        }
        if (effectiveEndDate) {
          pool = pool.filter(l => {
            const d = (l.operationalDate || l.timestampStart || '').slice(0, 10);
            return !d || d <= effectiveEndDate;
          });
        }
        if (selectedLogType === 'FLIGHT' && effectiveCategory && effectiveCategory !== 'ALL') {
          pool = pool.filter(l => {
            const cat = String(l.intDom || (l.isDomestic ? 'DOM' : 'INT')).toUpperCase();
            return cat === effectiveCategory;
          });
        }
        if (selectedLogType === 'FILLING_STATION' && filterFuelType !== 'ALL') {
          pool = pool.filter(l => (l.flightNumber || '').toUpperCase().includes(filterFuelType.toUpperCase()));
        }
        if (selectedLogType === 'FILLING_STATION' && filterStation !== 'ALL') {
          pool = pool.filter(l => (l.flightNumber || '').toUpperCase().includes(`-${filterStation.toUpperCase()}-`));
        }

        // Full all-column structured + fuzzy + date match!
        const matched = pool.filter(l => matchesArchiveRecord(l, qParsed, { staffNameLookup, tab: selectedLogType }).matched);
        const sortedMatched = sortClientLogs(matched);
        fetchedTotalCount = sortedMatched.length;
        fetchedTotalVolume = sortedMatched.reduce((sum, l) => sum + (Number(l.volume) || 0), 0);
        const startIdx = (currentPage - 1) * pageSize;
        fetchedLogsList = sortedMatched.slice(startIdx, startIdx + pageSize);
      }

      // Filter out any logs that were recently deleted in this session
      try {
        const rawDel = localStorage.getItem('fms_deleted_log_ids');
        if (rawDel) {
          const deletedIds: string[] = JSON.parse(rawDel);
          if (Array.isArray(deletedIds) && deletedIds.length > 0) {
            const delSet = new Set(deletedIds);
            fetchedLogsList = fetchedLogsList.filter(l => !delSet.has(l.id) && (!l.deliveryNumber || !delSet.has(l.deliveryNumber)));
          }
        }
      } catch {}

      setLogs(fetchedLogsList);
      setTotalCount(fetchedTotalCount);
      setTotalVolume(fetchedTotalVolume);
    } catch (error) {
      console.error('Error fetching logs:', error);
    } finally {
      setLoading(false);
    }
  };

  // Client-side memoized sorting so edited ticket numbers and dates sort immediately using new values
  const sortedLogs = useMemo(() => {
    if (!logs || logs.length === 0) return [];
    const list = [...logs];
    return list.sort((a, b) => {
      if (archiveSortField === 'ticket') {
        const aNum = parseInt((a.deliveryNumber || '').replace(/\D/g, ''), 10) || 0;
        const bNum = parseInt((b.deliveryNumber || '').replace(/\D/g, ''), 10) || 0;
        return archiveSortOrder === 'asc' ? aNum - bNum : bNum - aNum;
      }
      if (archiveSortField === 'date') {
        const aDateStr = a.operationalDate || (a.timestampStart ? a.timestampStart.split('T')[0] : '');
        const bDateStr = b.operationalDate || (b.timestampStart ? b.timestampStart.split('T')[0] : '');
        const aTime = aDateStr ? new Date(aDateStr).getTime() : 0;
        const bTime = bDateStr ? new Date(bDateStr).getTime() : 0;
        if (aTime !== bTime) {
          return archiveSortOrder === 'asc' ? aTime - bTime : bTime - aTime;
        }
        const aSec = a.timestampStart ? new Date(a.timestampStart).getTime() : 0;
        const bSec = b.timestampStart ? new Date(b.timestampStart).getTime() : 0;
        return archiveSortOrder === 'asc' ? aSec - bSec : bSec - aSec;
      }
      return 0;
    });
  }, [logs, archiveSortField, archiveSortOrder]);

  // Reset page to 1 when filters or tabs change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    selectedLogType,
    filterStartDate,
    filterEndDate,
    searchTerm,
    filterFlightCategory,
    filterFuelType,
    filterEquipment,
    filterStation,
    totalizerEquipment,
    archiveSortField,
    archiveSortOrder,
    totalizerSortField,
    totalizerSortOrder
  ]);

  // Re-fetch logs when page, page size, or filters change (debounced for search term changes)
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchLogs();
    }, 400);
    return () => clearTimeout(timer);
  }, [
    currentPage,
    pageSize,
    selectedLogType,
    filterStartDate,
    filterEndDate,
    searchTerm,
    filterFlightCategory,
    filterFuelType,
    filterEquipment,
    filterStation,
    totalizerEquipment,
    archiveSortField,
    archiveSortOrder,
    totalizerSortField,
    totalizerSortOrder
  ]);

  useEffect(() => {
    setEditError(null);
    if (editingLog) {
      document.documentElement.classList.add('modal-open');
    } else {
      document.documentElement.classList.remove('modal-open');
      setShowConfirmDelete(false);
    }
    return () => {
      document.documentElement.classList.remove('modal-open');
    };
  }, [editingLog]);

  const handleSaveEdit = async () => {
    if (!editingLog) return;
    
    const type = resolveLogType(editingLog);
    
    // Validate ticket number
    const rawTicket = (editForm.deliveryNumber || '').trim().toUpperCase();
    let finalCleanTicket = rawTicket;
    if (rawTicket && !rawTicket.startsWith('MLE-')) {
      finalCleanTicket = `MLE-${rawTicket}`;
    }
    const cleanDigits = rawTicket.replace(/\D/g, '');
    const currentTicketCanonical = (editingLog.deliveryNumber || '').trim().toUpperCase();

    if (type !== 'BRIDGING') {
      const isInternalJetLog = isInternalMaclFlightLog(editingLog);
      const isCustomSeries = finalCleanTicket.includes('-D-') || finalCleanTicket.includes('-P-') || finalCleanTicket.includes('-MGO-');
      if (!isInternalJetLog && !isCustomSeries && cleanDigits.length !== 6) {
        setEditError('Delivery ticket number must be exactly 6 numeric digits.');
        return;
      } else if (isCustomSeries && finalCleanTicket.length < 6) {
        setEditError('Delivery ticket number format is invalid.');
        return;
      }
      // If the ticket number has NOT changed, skip duplicate validation
      if (finalCleanTicket !== currentTicketCanonical) {
        const allKnownLogs = [...(flightLogs || []), ...(logs || [])];
        const dupCheck = await checkDuplicateTicketAcrossJetA1(finalCleanTicket, editingLog.id, allKnownLogs, editingLog.deliveryNumber);
        if (dupCheck.isDuplicate) {
          setEditError(dupCheck.message || `Delivery ticket number ${finalCleanTicket} is already in use in another operation.`);
          return;
        }
      }
    }

    setSaving(true);
    setEditError(null);
    try {
      let updatedPayload: Partial<FlightLog> = {};

      if (type === 'SEAPLANE') {
        updatedPayload = {
          flightNumber: `SEAPLANE-${editForm.seaplaneOperator.toUpperCase()}`,
          aircraftReg: `PUMP-${editForm.seaplanePumpId.toUpperCase()}`,
          vehicleId: editForm.seaplanePumpId.toUpperCase(),
          deliveryNumber: finalCleanTicket || undefined,
          volume: Number(editForm.volume),
          meterOpen: 0,
          meterClose: Number(editForm.volume),
          operationalDate: editForm.date || editingLog.operationalDate,
          timestampStart: combineDateAndTime(editForm.date, editForm.timeStart),
          timestampFinalEnd: combineDateAndTime(editForm.date, editForm.timeEnd),
          airline: editForm.seaplaneOperator.toUpperCase(),
          operatorName: editForm.seaplaneOperator.toUpperCase(),
          co: editForm.seaplaneOperator.toUpperCase(),
          officer: editForm.seaplaneCo,
          tacticalOperator: editForm.seaplaneCo,
          isDomestic: true,
          intDom: 'DOM',
          remarks: editForm.remarks || `Seaplane Volume logged for ${editForm.seaplaneOperator}`
        };
        await supabaseService.updateFlightLog(editingLog.id, updatedPayload as any, editingLog.deliveryNumber || undefined);
      } else if (type === 'MARINE') {
        const remarksStr = `Marine Loading for ${editForm.marineVesselName} (Supervised by ${editForm.marineSupervisor})`;
        updatedPayload = {
          flightNumber: `VESSEL-${editForm.marineVesselName.toUpperCase()}`,
          aircraftReg: `VESSEL-${editForm.marineVesselName.toUpperCase()}`,
          vehicleId: editForm.marineRefuellerId.toUpperCase(),
          operatorId: editForm.marineOperatorId,
          deliveryNumber: finalCleanTicket || undefined,
          volume: Number(editForm.volume),
          meterOpen: Number(editForm.meterOpen),
          meterClose: Number(editForm.meterClose),
          appearanceCheck: editForm.marineVisualCheck,
          waterCheck: editForm.marineWaterCheck,
          operationalDate: editForm.date || editingLog.operationalDate,
          timestampStart: combineDateAndTime(editForm.date, editForm.timeStart),
          timestampFinalEnd: combineDateAndTime(editForm.date, editForm.timeEnd),
          isDomestic: true,
          intDom: 'DOM',
          remarks: remarksStr
        };
        await supabaseService.updateFlightLog(editingLog.id, updatedPayload as any, editingLog.deliveryNumber || undefined);
      } else if (type === 'FILLING_STATION') {
        const remarksStr = `Ground support refuel: ${editForm.fillingVehicleReg} loaded with ${editForm.volume}L ${editForm.fillingFuelType} (On account of: ${editForm.fillingDriverName}, Payment: ${editForm.fillingPaymentMode}, Received by: ${editForm.fillingReceivedBy}, Equipment: ${editForm.fillingEquipmentName})`;
        await supabaseService.updateFillingStationLog(editingLog.id, {
          station: editForm.fillingStation,
          fuelType: editForm.fillingFuelType,
          date: editForm.date,
          invoiceNumber: finalCleanTicket ? finalCleanTicket.replace(/^MLE-/, '') : cleanDigits,
          vehicleReg: editForm.fillingVehicleReg.toUpperCase(),
          driverName: editForm.fillingDriverName,
          volume: Number(editForm.volume),
          paymentMode: editForm.fillingPaymentMode,
          receivedBy: editForm.fillingReceivedBy,
          equipmentName: editForm.fillingEquipmentName,
          remarks: remarksStr
        });
        updatedPayload = {
          deliveryNumber: finalCleanTicket,
          volume: Number(editForm.volume),
          operationalDate: editForm.date,
          remarks: remarksStr
        };
      } else if (type === 'BRIDGING') {
        await supabaseService.updateBridgingLog(editingLog.id, {
          sourceTankId: editForm.bridgingSourceTankId,
          vehicleId: editForm.bridgingVehicleId,
          volume: Number(editForm.volume),
          startTime: editForm.timeStart,
          endTime: editForm.timeEnd,
          date: editForm.date,
          visualCheckPassed: editForm.bridgingVisualCheck,
          cwdCheckPassed: editForm.bridgingCwdCheck,
          density: editForm.bridgingDensity ? Number(editForm.bridgingDensity) : undefined,
          temperature: editForm.bridgingTemperature ? Number(editForm.bridgingTemperature) : undefined,
          operatorId: editForm.bridgingOperatorId,
          co: editForm.bridgingSupervisor
        });
        updatedPayload = {
          volume: Number(editForm.volume),
          operationalDate: editForm.date
        };
      } else {
        updatedPayload = {
          flightNumber: editForm.flightNumber,
          aircraftReg: editForm.aircraftReg,
          aircraftType: editForm.aircraftType,
          stand: editForm.stand,
          deliveryNumber: finalCleanTicket || undefined,
          volume: Number(editForm.volume),
          meterOpen: Number(editForm.meterOpen),
          meterClose: Number(editForm.meterClose),
          remarks: editForm.remarks,
          std: editForm.std || undefined,
          tobt: editForm.tobt || undefined,
          frtAirline: editForm.frtAirline || undefined,
          frtAocc: editForm.frtAocc || undefined,
          frtFor: editForm.frtFor || undefined,
          operationalDate: editForm.date || editingLog.operationalDate,
          timestampArrived: combineDateAndTime(editForm.date, editForm.timeArrived),
          timestampPosition: combineDateAndTime(editForm.date, editForm.timePosition),
          timestampStart: combineDateAndTime(editForm.date, editForm.timeStart),
          timestampInitialEnd: combineDateAndTime(editForm.date, editForm.timeInitialEnd || editForm.timeEnd),
          timestampFinalStart: combineDateAndTime(editForm.date, editForm.timeFinalStart),
          timestampFinalEnd: combineDateAndTime(editForm.date, editForm.timeFinalEnd),
          timestampClearance: combineDateAndTime(editForm.date, editForm.timeClearance),
          isDomestic: editForm.isDomestic,
          intDom: editForm.intDom
        };
        await supabaseService.updateFlightLog(editingLog.id, updatedPayload, editingLog.deliveryNumber || undefined);
      }

      // Immediately update local logs state and context
      setLogs(prev => prev.map(l => l.id === editingLog.id ? { ...l, ...updatedPayload } : l));
      if (updateFlightLog) {
        updateFlightLog(editingLog.id, updatedPayload);
      }
      if (updateFlightDeduction) {
        updateFlightDeduction(editingLog.id, updatedPayload, editingLog.deliveryNumber || undefined);
      }

      setEditingLog(null);
      await fetchLogs();
    } catch (error: any) {
      console.error('Error updating log:', error);
      setEditError(error?.message || 'Failed to update log.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLog = async () => {
    if (!editingLog) return;

    setSaving(true);
    try {
      // 0. Store deleted log ID and deliveryNumber in localStorage blacklist so fast refreshData won't resurrect it
      try {
        const rawDel = localStorage.getItem('fms_deleted_log_ids');
        const deletedIds: string[] = rawDel ? JSON.parse(rawDel) : [];
        if (editingLog.id && !deletedIds.includes(editingLog.id)) deletedIds.push(editingLog.id);
        if (editingLog.deliveryNumber && !deletedIds.includes(editingLog.deliveryNumber)) deletedIds.push(editingLog.deliveryNumber);
        localStorage.setItem('fms_deleted_log_ids', JSON.stringify(deletedIds.slice(-500)));
      } catch {}

      // 1. Find matching flight jobs across BOTH raw DB jobs and merged jobs, then reset status to PENDING and clear clearance/vehicle/deliveryNumber
      const cleanFn = (editingLog.flightNumber || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
      const cleanFnCompact = cleanFn.replace(/([A-Z]+)0+([0-9]+)/, '$1$2');
      const spacedWildcard = cleanFn.replace(/^([A-Z]+)(\d+)$/, '$1%$2');
      const targetDate = editingLog.operationalDate ? editingLog.operationalDate.split('T')[0] : '';

      const allCandidateJobs = new Map<string, any>();
      [...(rawFlightJobs || []), ...(flightJobs || [])].forEach(job => {
        if (job && job.id && !allCandidateJobs.has(job.id)) {
          allCandidateJobs.set(job.id, job);
        }
      });

      const matchingJobs = Array.from(allCandidateJobs.values()).filter(job => {
        const matchDeliv = Boolean(editingLog.deliveryNumber && job.deliveryNumber === editingLog.deliveryNumber);
        if (matchDeliv) return true;

        const jobFn = (job.flightNumber || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
        const matchFn = Boolean(cleanFn && (jobFn === cleanFn || jobFn.replace(/([A-Z]+)0+([0-9]+)/, '$1$2') === cleanFnCompact));
        if (!matchFn) return false;

        const jobDate = job.date ? job.date.split('T')[0] : '';
        if (jobDate && targetDate && jobDate !== targetDate) return false;
        return true;
      });

      const resetPayload: any = {
        status: 'PENDING',
        vehicleId: null,
        deliveryNumber: null,
        timestampClearance: null
      };

      for (const matchingJob of matchingJobs) {
        await updateFlightJob(matchingJob.id, {
          ...resetPayload,
          flightNumber: matchingJob.flightNumber || editingLog.flightNumber,
          ...(matchingJob.date || targetDate ? { date: matchingJob.date || targetDate } : {})
        });
      }

      // Also directly reset in Supabase flight_jobs table (handles spacing differences like "TK 741" vs "TK741" and jobs outside current shift view)
      try {
        const dbResetRow = {
          status: 'PENDING',
          vehicle_id: null,
          delivery_number: null,
          timestamp_clearance: null
        };
        const resetPromises: PromiseLike<any>[] = [];

        if (editingLog.deliveryNumber) {
          resetPromises.push(
            supabase.from('flight_jobs').update(dbResetRow).eq('delivery_number', editingLog.deliveryNumber)
          );
        }
        if (editingLog.flightNumber) {
          resetPromises.push(
            supabase.from('flight_jobs').update(dbResetRow).eq('flight_number', editingLog.flightNumber).eq('status', 'COMPLETED')
          );
        }
        if (spacedWildcard) {
          resetPromises.push(
            supabase.from('flight_jobs').update(dbResetRow).ilike('flight_number', `%${spacedWildcard}%`).eq('status', 'COMPLETED')
          );
        }
        if (cleanFn && cleanFn !== spacedWildcard) {
          resetPromises.push(
            supabase.from('flight_jobs').update(dbResetRow).ilike('flight_number', `%${cleanFn}%`).eq('status', 'COMPLETED')
          );
        }
        await Promise.allSettled(resetPromises);
      } catch (sbErr) {
        console.warn('[LogHistory] Direct Supabase flight_jobs reset skipped:', sbErr);
      }

      // 2. Immediately remove from local operational state, broadcast cross-device delete, & reset briefing cache
      if (deleteFlightLogEntry) {
        deleteFlightLogEntry(editingLog.id, editingLog.flightNumber, editingLog.deliveryNumber, targetDate);
      }

      // 2.5 Rollback real-time balance deduction in Finance Module and refund customer account
      if (rollbackFlightDeduction) {
        rollbackFlightDeduction({
          id: editingLog.id,
          deliveryNumber: editingLog.deliveryNumber,
          flightNumber: editingLog.flightNumber,
          volume: editingLog.volume
        });
      }

      // 3. Delete from backend database & cache
      if (editingLog.logType === 'BRIDGING' || resolveLogType(editingLog) === 'BRIDGING') {
        await supabaseService.deleteBridgingLog(editingLog.id);
      } else if (editingLog.logType === 'FILLING_STATION' || resolveLogType(editingLog) === 'FILLING_STATION') {
        await supabaseService.deleteFillingStationLog(editingLog.id);
      } else {
        await supabaseService.deleteFlightLog(editingLog.id, editingLog.flightNumber, editingLog.deliveryNumber);
      }

      // Also clean up any lingering local session cache for this flight
      try {
        Object.keys(localStorage).forEach(k => {
          if (k.startsWith('fms_active_flight_')) {
            const raw = localStorage.getItem(k);
            if (raw) {
              const af = JSON.parse(raw);
              const afNo = (af?.flightNumber || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
              if (afNo === cleanFn || (editingLog.deliveryNumber && af?.deliveryNumber === editingLog.deliveryNumber)) {
                localStorage.removeItem(k);
              }
            }
          }
        });
      } catch {}

      // Immediately filter local state in LogHistory
      setLogs(prev => prev.filter(l => l.id !== editingLog.id && (!editingLog.deliveryNumber || l.deliveryNumber !== editingLog.deliveryNumber)));

      setEditingLog(null);
      setShowConfirmDelete(false);
      await fetchLogs();
      if (refreshData) {
        refreshData().catch(e => console.warn('[LogHistory] Background refreshData error:', e));
      }
    } catch (error) {
      console.error('Error deleting log:', error);
    } finally {
      setSaving(false);
    }
  };



  const currentEditingLogType = editingLog ? resolveLogType(editingLog) : selectedLogType;
  const isValidTicket = currentEditingLogType === 'BRIDGING' || 
    editForm.deliveryNumber.replace(/\D/g, '').length === 6 ||
    (editForm.deliveryNumber.toUpperCase().includes('P-') || editForm.deliveryNumber.toUpperCase().includes('D-') || editForm.deliveryNumber.toUpperCase().includes('MGO-'));

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-outline pb-5 sm:pb-6">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <History className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight mb-1">
              OPERATION <span className="font-medium italic text-primary">ARCHIVE</span>
            </h1>
            <div className="flex items-center space-x-3">
               <span className="text-xs font-bold text-on-surface-dim opacity-60 uppercase tracking-widest font-mono">Registry: Task Control</span>
               <div className="h-1 w-1 rounded-full bg-on-surface-dim opacity-30"></div>
               <span className="text-xs font-bold text-primary uppercase tracking-widest">Historical Engagement Audit</span>
            </div>
          </div>
        </div>
        <div className="flex space-x-3 w-full md:w-auto">
             <div className="relative flex-1 md:w-96">
                <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 h-4 w-4 text-primary opacity-60 pointer-events-none" />
                <input 
                    ref={searchInputRef}
                    type="text" 
                    placeholder="Search archive..." 
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-11 pr-20 py-3.5 bg-surface-dim border border-outline rounded-2xl text-xs sm:text-sm font-semibold tracking-wide focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all text-on-surface"
                />
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchTerm('');
                        searchInputRef.current?.focus();
                      }}
                      className="p-1.5 rounded-lg text-on-surface-dim hover:text-error hover:bg-error/10 transition-colors cursor-pointer"
                      title="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSearchHelp(prev => !prev)}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${showSearchHelp ? 'text-primary bg-primary/10' : 'text-on-surface-dim hover:text-primary hover:bg-primary/10'}`}
                    title="Search filter tips"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                  </button>
                </div>
                {showSearchHelp && (
                  <div className="absolute right-0 top-full mt-2 w-80 bg-surface-lowest border border-outline rounded-2xl shadow-premium p-4 z-50 animate-in fade-in slide-in-from-top-1">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-primary">Smart Archive Search</span>
                      <button type="button" onClick={() => setShowSearchHelp(false)} className="text-on-surface-dim hover:text-on-surface cursor-pointer">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[11px] text-on-surface-dim mb-3 leading-relaxed">
                      Searches every column (dates, airlines, flight no, reg, aircraft type, equipment, stand, pit, ticket, crew, timings, remarks, volume).
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {['13-dec', 'cat:DOM', 'eq:RF-04', 'vol:>30000', 'stand:12', '-VOID', 'A350'].map(ex => (
                        <button
                          key={ex}
                          type="button"
                          onClick={() => {
                            setSearchTerm(prev => prev.trim() ? `${prev.trim()} ${ex}` : ex);
                            setShowSearchHelp(false);
                            searchInputRef.current?.focus();
                          }}
                          className="px-2 py-1 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 text-[10px] font-mono font-bold transition-colors cursor-pointer"
                        >
                          {ex}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
             </div>
             <button 
                 onClick={() => setShowFilters(!showFilters)}
                 className={`p-3.5 rounded-2xl transition-all border hover:scale-105 active:scale-95 cursor-pointer flex items-center justify-center shrink-0 ${
                   showFilters 
                     ? 'kinetic-gradient text-white border-transparent shadow-premium' 
                     : 'bg-surface-dim text-on-surface-dim border-outline hover:border-primary/50 hover:bg-primary/5'
                 }`}
             >
                <Filter className="w-5 h-5" />
             </button>
             {user && ![UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR].includes(user.role) && (
               <button
                 type="button"
                 onClick={() => {
                   try {
                     let csvRows: string[] = [];
                     if (selectedLogType === 'SHIPMENTS') {
                       csvRows.push(['Date', 'Vessel', 'Shipment No', 'Product', 'Receiving Tanks', 'Observed Vol (L)', 'Volume @ 15C (L)', 'Quantity (MT)', 'Status'].join(','));
                       shipmentArchiveRecords.forEach(r => {
                         csvRows.push([r.date, `"${r.vesselName}"`, `"${r.shipmentNo}"`, `"${r.product}"`, `"${r.tanksLabel}"`, r.observedLiters, r.volume15Liters, r.quantityMt, r.status].join(','));
                       });
                     } else {
                       csvRows.push(['Date', 'Airline/Customer', 'Flight/Task', 'Aircraft Reg', 'Equipment', 'Volume (L)', 'Ticket'].join(','));
                       sortedLogs.forEach(l => {
                         csvRows.push([getDisplayOperationalDate(l), `"${l.co || l.airline || ''}"`, `"${l.flightNumber || ''}"`, `"${l.aircraftReg || ''}"`, `"${l.vehicleId || ''}"`, l.volume || 0, `"${l.deliveryNumber || ''}"`].join(','));
                       });
                     }
                     const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
                     const url = URL.createObjectURL(blob);
                     const a = document.createElement('a');
                     a.href = url;
                     a.download = `FMS_${selectedLogType}_ARCHIVE_${serverTimeService.getServerDate()}.csv`;
                     a.click();
                     URL.revokeObjectURL(url);
                   } catch (e) {
                     console.error('CSV export error:', e);
                   }
                 }}
                 className="flex items-center justify-center p-3.5 sm:px-6 sm:py-3.5 kinetic-gradient text-white rounded-2xl text-xs font-bold uppercase tracking-wider shadow-premium hover:scale-105 active:scale-95 transition-all cursor-pointer"
               >
                  <Download className="w-5 h-5 sm:w-4 sm:h-4 sm:mr-2.5" />
                  <span className="hidden sm:inline">Export CSV</span>
               </button>
             )}
        </div>
      </div>

      {/* Active parsed smart search chips */}
      {parsedQuery.chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 -mt-6 animate-in fade-in duration-200">
          <span className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-60">Active Filters:</span>
          {parsedQuery.chips.map(chip => (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                const updated = searchTerm
                  .replace(chip.rawToken, '')
                  .replace(/\s+/g, ' ')
                  .trim();
                setSearchTerm(updated);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border transition-all cursor-pointer hover:opacity-80 ${
                chip.kind === 'negate'
                  ? 'bg-error/10 text-error border-error/25'
                  : chip.kind === 'date'
                  ? 'bg-primary/15 text-primary border-primary/30'
                  : chip.kind === 'volume'
                  ? 'bg-warning/15 text-warning border-warning/30'
                  : 'bg-surface-dim text-on-surface border-outline'
              }`}
              title="Click to remove filter"
            >
              <span>{chip.label}</span>
              <X className="w-3 h-3" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => setSearchTerm('')}
            className="text-[10px] font-black uppercase tracking-widest text-error hover:underline ml-1 cursor-pointer"
          >
            Clear All
          </button>
        </div>
      )}

      {/* Log Type Filter Tabs (squircle dynamic sliding indicator supporting Shipments) */}
      <div
        ref={tabPill.containerRef}
        className="bg-surface-dim p-1 rounded-xl border border-outline relative flex items-center gap-0.5 w-full overflow-x-auto no-scrollbar shadow-inner max-w-fit mx-auto md:mx-0"
      >
        <div
          className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none will-change-transform"
          style={{ left: tabPill.style.left, width: tabPill.style.width, opacity: tabPill.style.opacity }}
        />
        {[
          { id: 'FLIGHT', label: 'Into-Plane', icon: Plane },
          { id: 'SEAPLANE', label: 'Seaplane', icon: Sailboat },
          { id: 'MARINE', label: 'Marine Loading', icon: Anchor },
          { id: 'FILLING_STATION', label: 'Filling Stations', icon: Fuel },
          { id: 'INTERNAL_SALES', label: 'Internal Sales', icon: ArrowLeftRight },
          { id: 'BRIDGING', label: 'Refueller Loading', icon: Truck },
          { id: 'TOTALIZER_READINGS', label: 'Totalizer Readings', icon: Gauge },
          { id: 'SHIPMENTS', label: 'Shipments', icon: Ship },
        ].map((tab) => {
          const isActive = selectedLogType === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              ref={tabPill.setItemRef(tab.id)}
              onClick={() => {
                setSelectedLogType(tab.id);
                setFilterFlightCategory('ALL');
                setFilterFuelType('ALL');
                setFilterEquipment('ALL');
                setFilterStation('ALL');
                setActiveTooltip(tab.label);
              }}
              className={`w-[46px] md:w-auto md:px-4 flex-shrink-0 flex items-center justify-center py-2.5 md:py-3 rounded-lg text-[11px] lg:text-xs font-bold uppercase tracking-wider relative z-10 transition-colors duration-300 active:scale-95 whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'text-white'
                  : 'text-on-surface-dim opacity-80 hover:text-on-surface hover:opacity-100'
              }`}
            >
              {/* Tooltip */}
              {activeTooltip === tab.label && (
                <div className="absolute bottom-full mb-3 bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[10px] font-bold text-on-surface uppercase tracking-wider shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-200 md:hidden">
                  {tab.label}
                  <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container" />
                  <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-outline -z-10 mt-[1px]" />
                </div>
              )}

              <Icon className="w-4 h-4 shrink-0 md:mr-2" />
              <span className="hidden md:inline">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>

      {showFilters && (
        <div className="flex flex-col gap-6 p-6 bg-surface-dim border border-outline rounded-[24px] animate-in slide-in-from-top-2 duration-300">
           <div className={`grid grid-cols-1 sm:grid-cols-2 ${selectedLogType === 'FILLING_STATION' ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-6 items-end`}>
              {/* Start Date */}
              <div className="flex flex-col">
                 <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2">Start Date</label>
                 <div className="relative">
                    <input 
                       type="date"
                       value={filterStartDate}
                       onChange={(e) => setFilterStartDate(e.target.value)}
                       onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {} }}
                       className="w-full pl-10 pr-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                    />
                    <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                 </div>
              </div>

              {/* End Date */}
              <div className="flex flex-col">
                 <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2">End Date</label>
                 <div className="relative">
                    <input 
                       type="date"
                       value={filterEndDate}
                       onChange={(e) => setFilterEndDate(e.target.value)}
                       onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {} }}
                       className="w-full pl-10 pr-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                    />
                    <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                 </div>
              </div>

               {/* Flight Category Dropdown (only on FLIGHT) */}
               {selectedLogType === 'FLIGHT' && (
                  <div className="flex flex-col">
                     <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2">Category</label>
                     <select
                        value={filterFlightCategory}
                        onChange={(e) => setFilterFlightCategory(e.target.value)}
                        className="w-full px-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                     >
                        <option value="ALL">ALL CATEGORIES</option>
                        <option value="INT">INTERNATIONAL (INT)</option>
                        <option value="DOM">DOMESTIC (DOM)</option>
                     </select>
                  </div>
               )}

              {/* Fuel Type Dropdown (only on FILLING_STATION) */}
              {selectedLogType === 'FILLING_STATION' && (
                 <div className="flex flex-col">
                    <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2">Fuel Type</label>
                    <select
                       value={filterFuelType}
                       onChange={(e) => setFilterFuelType(e.target.value)}
                       className="w-full px-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                    >
                       <option value="ALL">ALL FUEL TYPES</option>
                       <option value="DIESEL">DIESEL</option>
                       <option value="PETROL">PETROL</option>
                    </select>
                 </div>
              )}

              {/* Fuel Type Dropdown (only on INTERNAL_SALES) */}
              {selectedLogType === 'INTERNAL_SALES' && (
                 <div className="flex flex-col">
                    <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2">Fuel Type</label>
                    <select
                       value={filterFuelType}
                       onChange={(e) => setFilterFuelType(e.target.value)}
                       className="w-full px-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                    >
                       <option value="ALL">ALL FUEL TYPES</option>
                       <option value="JET_A1">JET A-1</option>
                       <option value="DIESEL">DIESEL</option>
                       <option value="PETROL">PETROL</option>
                    </select>
                 </div>
              )}

              {/* Station Dropdown (only on FILLING_STATION) */}
              {selectedLogType === 'FILLING_STATION' && (
                 <div className="flex flex-col">
                    <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2">Station</label>
                    <select
                       value={filterStation}
                       onChange={(e) => setFilterStation(e.target.value)}
                       className="w-full px-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                    >
                       <option value="ALL">ALL STATIONS</option>
                       <option value="AFS">AIRSIDE (AFS)</option>
                       <option value="LFS">LANDSIDE (LFS)</option>
                    </select>
                 </div>
              )}

              {/* Refueller Equipment Dropdown (only on BRIDGING) */}
              {selectedLogType === 'BRIDGING' && (
                 <div className="flex flex-col">
                    <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2">Refueller Equipment</label>
                    <select
                       value={filterEquipment}
                       onChange={(e) => setFilterEquipment(e.target.value)}
                       className="w-full px-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                    >
                       <option value="ALL">ALL REFUELLERS</option>
                       {(equipment || []).filter(eq => eq.type === EquipmentType.REFUELLER).map(eq => (
                          <option key={eq.id} value={eq.id}>{eq.id}</option>
                       ))}
                    </select>
                 </div>
              )}

              {/* Totalizer Equipment Dropdown */}
              {selectedLogType === 'TOTALIZER_READINGS' && (
                 <div className="flex flex-col">
                    <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2 font-mono">Equipment Filter</label>
                    <select
                       value={totalizerEquipment}
                       onChange={(e) => setTotalizerEquipment(e.target.value)}
                       className="w-full px-4 py-3 bg-surface-lowest border border-outline rounded-xl text-[12px] font-bold text-on-surface focus:border-primary outline-none cursor-pointer"
                    >
                       <option value="ALL">ALL EQUIPMENT (RF & HD)</option>
                       {Array.from(new Set((logs || []).map(l => l.vehicleId).filter(Boolean))).sort().map(eqId => (
                          <option key={eqId} value={eqId}>{eqId}</option>
                       ))}
                    </select>
                 </div>
              )}

              {/* Clear Filters / Volume Summary */}
              <div className={`flex items-end justify-between sm:col-span-2 lg:col-span-1 gap-4 ${selectedLogType === 'FILLING_STATION' ? 'lg:col-start-5' : 'lg:col-start-4'}`}>
                 {(filterStartDate || filterEndDate || (selectedLogType === 'FLIGHT' && filterFlightCategory !== 'ALL') || (selectedLogType === 'FILLING_STATION' && (filterFuelType !== 'ALL' || filterStation !== 'ALL')) || (selectedLogType === 'BRIDGING' && filterEquipment !== 'ALL')) && (
                    <button 
                       onClick={() => {
                          setFilterStartDate('');
                          setFilterEndDate('');
                          setFilterFlightCategory('ALL');
                          setFilterFuelType('ALL');
                          setFilterEquipment('ALL');
                          setFilterStation('ALL');
                       }} 
                       className="text-[10px] font-black text-error uppercase tracking-widest hover:underline flex items-center justify-center p-3 rounded-xl bg-error/10 hover:bg-error/20 md:bg-transparent md:p-0 md:h-[46px]"
                       title="Clear Filters"
                    >
                       <X className="w-4 h-4 md:mr-1.5" />
                       <span className="hidden md:inline">Clear Filters</span>
                    </button>
                 )}
                 <div className="bg-surface-lowest p-4 rounded-xl border border-outline flex flex-col items-end min-w-[150px] ml-auto">
                    <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-1">Total Volume</span>
                    <span className="text-xl font-mono font-black text-primary">{totalVolume.toLocaleString()} <span className="text-[10px] opacity-50">L</span></span>
                 </div>
              </div>
           </div>
        </div>
      )}

      <div className="card-premium overflow-hidden">
        {loading ? (
          <div className="p-32 flex flex-col items-center justify-center">
            <Logo className="w-12 h-12 text-primary animate-pulse drop-shadow-[0_0_15px_rgba(1,155,201,0.5)] mb-6" />
            <p className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.3em] opacity-40 animate-pulse">Syncing Archive Database...</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-surface-dim/50 border-b border-outline">
                  {selectedLogType === 'FLIGHT' && (
                    <>
                      {renderSortableHeader('date', 'Operational Date', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Airline / Customer</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Flight No</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Type</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Aircraft Reg / Type</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Equipment</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Volume (L)</th>
                      {renderSortableHeader('ticket', 'Ticket', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Registry</th>
                    </>
                  )}
                  {selectedLogType === 'SEAPLANE' && (
                    <>
                      {renderSortableHeader('date', 'Date', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Airline / Customer</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Pump ID</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Volume (L)</th>
                      {renderSortableHeader('ticket', 'Ticket', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Verifying Officer</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Registry</th>
                    </>
                  )}
                  {selectedLogType === 'FILLING_STATION' && (
                    <>
                      {renderSortableHeader('date', 'Date', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Station</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Product</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Vehicle Reg</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Volume (L)</th>
                      {renderSortableHeader('ticket', 'Invoice', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Registry</th>
                    </>
                  )}
                  {selectedLogType === 'INTERNAL_SALES' && (
                    <>
                      {renderSortableHeader('ticket', 'Delivery', 'px-4 lg:px-5')}
                      {renderSortableHeader('date', 'Date', 'px-4 lg:px-5')}
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Fuel</th>
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Customer Name</th>
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Department</th>
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">EQ</th>
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Method</th>
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Service</th>
                      <th className="px-4 lg:px-5 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Volume</th>
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">EQ Operator</th>
                      <th className="px-4 lg:px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Officer</th>
                      <th className="px-4 lg:px-5 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Registry</th>
                    </>
                  )}
                  {selectedLogType === 'MARINE' && (
                    <>
                      {renderSortableHeader('date', 'Date', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Vessel Name</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Source RF</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Volume (L)</th>
                      {renderSortableHeader('ticket', 'Ticket', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Verifying Officer</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Operator Name</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Registry</th>
                    </>
                  )}
                  {selectedLogType === 'BRIDGING' && (
                    <>
                      {renderSortableHeader('date', 'Date', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Source Tank</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Refueller</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Volume (L)</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Time (Start / End)</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Registry</th>
                    </>
                  )}
                  {selectedLogType === 'SHIPMENTS' && (
                    <>
                      {renderSortableHeader('date', 'Arrival / Date', 'px-5 lg:px-6')}
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Vessel</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Shipment / Report No</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Product</th>
                      <th className="px-5 lg:px-6 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Receiving Tanks</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Volume (L)</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Quantity (MT)</th>
                      <th className="px-5 lg:px-6 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Status</th>
                    </>
                  )}
                  {selectedLogType === 'TOTALIZER_READINGS' && (
                    <>
                      <th className="px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Date</th>
                      <th className="px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Customer / Task</th>
                      <th className="px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Meter Number</th>
                      <th 
                        onClick={() => {
                          if (totalizerSortField === 'meterOpen') {
                            setTotalizerSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
                          } else {
                            setTotalizerSortField('meterOpen');
                            setTotalizerSortOrder('desc');
                          }
                        }}
                        className="px-5 py-4 text-right text-[11px] lg:text-xs font-bold text-primary uppercase tracking-wider cursor-pointer hover:underline"
                      >
                        Opening Reading {totalizerSortField === 'meterOpen' ? (totalizerSortOrder === 'asc' ? '↑' : '↓') : '↕'}
                      </th>
                      <th 
                        onClick={() => {
                          if (totalizerSortField === 'meterClose') {
                            setTotalizerSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
                          } else {
                            setTotalizerSortField('meterClose');
                            setTotalizerSortOrder('desc');
                          }
                        }}
                        className="px-5 py-4 text-right text-[11px] lg:text-xs font-bold text-primary uppercase tracking-wider cursor-pointer hover:underline"
                      >
                        Closing Reading {totalizerSortField === 'meterClose' ? (totalizerSortOrder === 'asc' ? '↑' : '↓') : '↕'}
                      </th>
                      <th className="px-5 py-4 text-right text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Total Volume</th>
                      <th className="px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Delivery Number</th>
                      <th className="px-5 py-4 text-left text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-60">Reading By</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {selectedLogType === 'SHIPMENTS' ? (
                  shipmentArchiveRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-20 text-center text-sm font-bold text-on-surface-dim uppercase tracking-wider opacity-50">
                        No tanker discharges recorded in Marine Oversight yet
                      </td>
                    </tr>
                  ) : (
                    shipmentArchiveRecords.map(rec => {
                      const isExp = expandedShipmentId === rec.id;
                      const volLiters = rec.volume15Liters || rec.observedLiters;
                      return (
                        <React.Fragment key={rec.id}>
                          <tr
                            onClick={() => setExpandedShipmentId(isExp ? null : rec.id)}
                            className={`hover:bg-primary/[0.03] transition-colors cursor-pointer ${isExp ? 'bg-primary/[0.04]' : ''}`}
                          >
                            <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                              <HighlightMatch text={formatOperationalDate(rec.date)} tokens={highlightTokens} />
                            </td>
                            <td className="px-5 lg:px-6 py-4 text-sm lg:text-base font-bold text-on-surface uppercase">
                              <HighlightMatch text={rec.vesselName} tokens={highlightTokens} />
                            </td>
                            <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-primary font-mono">
                              <HighlightMatch text={rec.shipmentNo} tokens={highlightTokens} />
                            </td>
                            <td className="px-5 lg:px-6 py-4">
                              <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold uppercase bg-primary/15 text-primary">
                                <HighlightMatch text={rec.product} tokens={highlightTokens} />
                              </span>
                            </td>
                            <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-semibold text-on-surface">
                              <HighlightMatch text={rec.tanksLabel} tokens={highlightTokens} />
                            </td>
                            <td className="px-5 lg:px-6 py-4 text-right text-sm lg:text-base font-bold text-on-surface font-mono">
                              {volLiters > 0 ? `${volLiters.toLocaleString()} L` : '-'}
                            </td>
                            <td className="px-5 lg:px-6 py-4 text-right text-sm lg:text-base font-bold text-primary font-mono">
                              {rec.quantityMt > 0 ? rec.quantityMt.toLocaleString(undefined, { maximumFractionDigits: 3 }) : '-'}
                            </td>
                            <td className="px-5 lg:px-6 py-4 text-right">
                              <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                                rec.status === 'COMPLETED' ? 'bg-success/15 text-success border border-success/30' :
                                'bg-warning/15 text-warning border border-warning/30'
                              }`}>
                                {rec.status}
                              </span>
                            </td>
                          </tr>
                          {isExp && (
                            <tr className="bg-surface-dim/40">
                              <td colSpan={8} className="px-6 py-5 border-t border-outline/40">
                                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 text-xs lg:text-sm">
                                  <div>
                                    <span className="block text-[11px] font-bold uppercase text-on-surface-dim opacity-60">Observed Vol (L)</span>
                                    <span className="font-mono font-bold text-on-surface">{rec.observedLiters > 0 ? `${rec.observedLiters.toLocaleString()} L` : '—'}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[11px] font-bold uppercase text-on-surface-dim opacity-60">B/L Density</span>
                                    <span className="font-mono font-bold text-on-surface">{rec.blDensity ? rec.blDensity.toFixed(4) : '—'}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[11px] font-bold uppercase text-on-surface-dim opacity-60">W.C.F</span>
                                    <span className="font-mono font-bold text-on-surface">{rec.wcf ? rec.wcf.toFixed(4) : '—'}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[11px] font-bold uppercase text-on-surface-dim opacity-60">US Barrels</span>
                                    <span className="font-mono font-bold text-on-surface">{rec.usBarrels ? Math.round(rec.usBarrels).toLocaleString() : '—'}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[11px] font-bold uppercase text-on-surface-dim opacity-60">Long Tons</span>
                                    <span className="font-mono font-bold text-on-surface">{rec.longTons ? rec.longTons.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'}</span>
                                  </div>
                                  <div>
                                    <span className="block text-[11px] font-bold uppercase text-on-surface-dim opacity-60">B/L Variance</span>
                                    <span className={`font-mono font-bold ${rec.diffMt < 0 ? 'text-error' : 'text-success'}`}>
                                      {rec.blQuantityMt > 0 ? `${rec.diffMt > 0 ? '+' : ''}${rec.diffMt.toFixed(3)} MT (${rec.pctDiff.toFixed(2)}%)` : '—'}
                                    </span>
                                  </div>
                                </div>
                                {rec.remarks && (
                                  <p className="mt-3 pt-3 border-t border-outline/30 text-xs lg:text-sm text-on-surface-dim">
                                    <strong className="text-on-surface">Remarks:</strong> {rec.remarks}
                                  </p>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )
                ) : sortedLogs.length === 0 ? (
                  <tr>
                    <td colSpan={selectedLogType === 'INTERNAL_SALES' ? 12 : (selectedLogType === 'TOTALIZER_READINGS' ? 8 : (selectedLogType === 'FLIGHT' ? 9 : (selectedLogType === 'MARINE' ? 8 : (selectedLogType === 'FILLING_STATION' ? 7 : 6))))} className="px-6 py-20 text-center text-sm font-bold text-on-surface-dim uppercase tracking-wider opacity-50">Zero matches in historical database</td>
                  </tr>
                ) : (
                  sortedLogs.map((log) => {
                      const isSeaplane = log.logType === 'SEAPLANE' || (log.flightNumber || '').startsWith('SEAPLANE-');
                      const seaplaneCustomer = log.airline || (log.flightNumber && log.flightNumber.startsWith('SEAPLANE-') ? log.flightNumber.replace('SEAPLANE-', '') : '') || log.co || 'N/A';
                      const seaplaneOfficer = log.officer || (log.co && log.co !== seaplaneCustomer ? log.co : '') || (log as any).tacticalOperator || '-';

                      const operatorName = (staff && staff.length > 0 ? staff : MOCK_USERS).find(u => 
                         u.id === log.operatorId || 
                         u.id.toLowerCase() === (log.tacticalOperator || '').toLowerCase() ||
                         u.name.toLowerCase() === (log.tacticalOperator || '').toLowerCase()
                       )?.name || log.tacticalOperator || '-';

                      const rawOfficer = isSeaplane && (!log.officer || log.officer === 'ITP Officer') ? seaplaneOfficer : log.officer;
                      const officerName = (staff && staff.length > 0 ? staff : MOCK_USERS).find(u => 
                         u.id === rawOfficer || 
                         u.id.toLowerCase() === (rawOfficer || '').toLowerCase() ||
                         u.name.toLowerCase() === (rawOfficer || '').toLowerCase()
                       )?.name || (rawOfficer && rawOfficer !== 'ITP Officer' ? rawOfficer : '-');
                      const isExpanded = expandedLogId === log.id;
                      
                      const seaplaneOp = seaplaneOfficer;
                      const customerName = isSeaplane
                        ? seaplaneCustomer
                        : (log.co || log.airline || (log.flightNumber && !log.flightNumber.startsWith('SEAPLANE-') ? log.flightNumber : 'N/A'));
                      const pumpId = log.vehicleId || log.aircraftReg.replace('PUMP-', '') || 'N/A';
                      
                      const groundData = parseGroundLog(log);
                      const marineData = parseMarineLog(log);
                      
                      const colSpanCount = selectedLogType === 'INTERNAL_SALES' ? 12 : (selectedLogType === 'TOTALIZER_READINGS' ? 8 : (selectedLogType === 'FLIGHT' ? 9 : (selectedLogType === 'MARINE' ? 8 : (selectedLogType === 'FILLING_STATION' ? 7 : (selectedLogType === 'SEAPLANE' ? 7 : 6)))));

                      return (
                        <React.Fragment key={log.id}>
                        <tr 
                          onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                          className={`hover:bg-primary/[0.02] transition-colors group cursor-pointer ${isExpanded ? 'bg-primary/[0.03]' : ''}`}
                        >
                          {/* FLIGHT View */}
                          {selectedLogType === 'FLIGHT' && (
                            <>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                                  <HighlightMatch text={getDisplayOperationalDate(log)} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-primary uppercase tracking-wide">
                                  <HighlightMatch text={log.co || log.airline || 'N/A'} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4">
                                  <div className="text-sm lg:text-base font-extrabold text-on-surface tracking-tight uppercase group-hover:text-primary transition-colors">
                                      <HighlightMatch text={log.flightNumber} tokens={highlightTokens} />
                                  </div>
                                  {isInternalMaclFlightLog(log) && log.operatorName ? (
                                      <div className="text-[11px] font-bold text-primary uppercase tracking-wider mt-0.5"><HighlightMatch text={log.operatorName} tokens={highlightTokens} /></div>
                                  ) : log.route ? (
                                      <div className="text-[11px] font-semibold text-on-surface-dim opacity-60 uppercase tracking-wider mt-0.5"><HighlightMatch text={log.route} tokens={highlightTokens} /></div>
                                  ) : null}
                              </td>
                              <td className="px-5 lg:px-6 py-4">
                                  {(() => {
                                    const isCancelled = String(log.airline || log.co || log.remarks || '').toUpperCase().includes('CANCELLED DELIVERY');
                                    const cat = isCancelled ? 'VOID' : String(log.intDom || (log.isDomestic ? 'DOM' : 'INT')).toUpperCase();
                                    let badgeClass = '';
                                    let badgeStyle = {};
                                    if (cat === 'VOID') {
                                      badgeClass = 'bg-error/15 text-error';
                                    } else if (cat === 'SEA') {
                                      badgeStyle = { backgroundColor: 'rgba(139, 92, 246, 0.15)', color: '#a78bfa' };
                                    } else if (cat === 'DOM') {
                                      badgeClass = 'bg-success/15 text-success';
                                    } else {
                                      badgeClass = 'bg-primary/15 text-primary';
                                    }
                                    return (
                                      <span 
                                        className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold tracking-wider uppercase ${badgeClass}`}
                                        style={badgeStyle}
                                      >
                                          {cat}
                                      </span>
                                    );
                                  })()}
                              </td>
                              <td className="px-5 lg:px-6 py-4">
                                  <div className="text-xs lg:text-sm font-bold text-on-surface uppercase tracking-wide"><HighlightMatch text={log.aircraftReg} tokens={highlightTokens} /></div>
                                  <div className="text-[11px] font-semibold text-on-surface-dim opacity-50 uppercase tracking-wider mt-0.5"><HighlightMatch text={log.aircraftType} tokens={highlightTokens} /></div>
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide font-mono">
                                  <HighlightMatch text={log.vehicleId} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-right text-sm lg:text-base font-bold text-on-surface font-mono">
                                  {(log.volume || 0).toLocaleString()}
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-left font-mono">
                                  {renderTicketCell(log.deliveryNumber)}
                              </td>
                            </>
                          )}

                          {/* SEAPLANE View */}
                          {selectedLogType === 'SEAPLANE' && (
                            <>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                                  <HighlightMatch text={getDisplayOperationalDate(log)} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-primary uppercase tracking-wide">
                                  <HighlightMatch text={customerName} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide font-mono">
                                  <HighlightMatch text={pumpId} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-right text-sm lg:text-base font-bold text-on-surface font-mono">
                                  <HighlightMatch text={(log.volume || 0).toLocaleString()} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-left font-mono">
                                  {renderTicketCell(log.deliveryNumber)}
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide uppercase">
                                  <HighlightMatch text={officerName} tokens={highlightTokens} />
                              </td>
                            </>
                          )}

                          {/* FILLING_STATION View */}
                          {selectedLogType === 'FILLING_STATION' && (
                            <>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                                  <HighlightMatch text={getDisplayOperationalDate(log)} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface uppercase tracking-wide">
                                  <HighlightMatch text={groundData.station} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface-dim uppercase tracking-wide">
                                  <HighlightMatch text={groundData.fuelType} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide font-mono">
                                  <HighlightMatch text={log.aircraftReg} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-right text-sm lg:text-base font-bold text-on-surface font-mono">
                                  <HighlightMatch text={(log.volume || 0).toLocaleString()} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-left font-mono">
                                  {renderTicketCell(log.deliveryNumber)}
                              </td>
                            </>
                          )}

                          {/* INTERNAL_SALES View */}
                          {selectedLogType === 'INTERNAL_SALES' && (() => {
                            const isale = flightLogToInternalSale(log);
                            const badgeCls =
                              isale.fuelType === 'JET_A1'
                                ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                                : isale.fuelType === 'DIESEL'
                                ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                                : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
                            return (
                              <>
                                <td className="px-4 lg:px-5 py-4 text-left font-mono whitespace-nowrap">
                                  {renderTicketCell(isale.deliveryNumber)}
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                                  <HighlightMatch text={formatOperationalDate(isale.operationalDate)} tokens={highlightTokens} />
                                </td>
                                <td className="px-4 lg:px-5 py-4 whitespace-nowrap">
                                  <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${badgeCls}`}>
                                    {formatFuelTypeLabel(isale.fuelType)}
                                  </span>
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-xs lg:text-sm font-bold text-on-surface uppercase whitespace-nowrap">
                                  <HighlightMatch text={isale.customerName} tokens={highlightTokens} />
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-xs lg:text-sm font-bold text-primary uppercase whitespace-nowrap">
                                  <HighlightMatch text={isale.department} tokens={highlightTokens} />
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-xs lg:text-sm font-mono font-bold text-on-surface uppercase whitespace-nowrap">
                                  <HighlightMatch text={isale.equipmentId || '-'} tokens={highlightTokens} />
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-xs font-bold text-on-surface-dim uppercase whitespace-nowrap">
                                  {isale.method}
                                </td>
                                <td className="px-4 lg:px-5 py-4 whitespace-nowrap">
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-dim border border-outline text-[10px] font-black uppercase text-on-surface">
                                    {isale.service}
                                  </span>
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-right text-sm lg:text-base font-bold text-on-surface font-mono whitespace-nowrap">
                                  {(isale.volume || 0).toLocaleString()}
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-xs lg:text-sm font-bold text-on-surface uppercase whitespace-nowrap">
                                  <HighlightMatch text={isale.eqOperator || '-'} tokens={highlightTokens} />
                                </td>
                                <td className="px-4 lg:px-5 py-4 text-xs lg:text-sm font-bold text-on-surface uppercase whitespace-nowrap">
                                  <HighlightMatch text={isale.officer || '-'} tokens={highlightTokens} />
                                </td>
                              </>
                            );
                          })()}

                          {/* MARINE View */}
                          {selectedLogType === 'MARINE' && (
                            <>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                                  <HighlightMatch text={getDisplayOperationalDate(log)} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-sm lg:text-base font-extrabold text-on-surface tracking-tight uppercase group-hover:text-primary transition-colors">
                                  <HighlightMatch text={marineData.vesselName || log.operatorName || 'N/A'} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide font-mono">
                                  <HighlightMatch text={log.vehicleId || 'N/A'} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-right text-sm lg:text-base font-bold text-on-surface font-mono">
                                  <HighlightMatch text={(log.volume || 0).toLocaleString()} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-left font-mono">
                                  {renderTicketCell(log.deliveryNumber)}
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide uppercase">
                                  <HighlightMatch text={officerName} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide uppercase font-mono">
                                  <HighlightMatch text={log.tacticalOperator || 'N/A'} tokens={highlightTokens} />
                              </td>
                            </>
                          )}

                          {/* BRIDGING View */}
                          {selectedLogType === 'BRIDGING' && (
                            <>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                                  <HighlightMatch text={getDisplayOperationalDate(log)} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface uppercase tracking-wide">
                                  <HighlightMatch text={log.aircraftReg /* sourceTankId */} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-xs lg:text-sm font-bold text-on-surface tracking-wide font-mono">
                                  <HighlightMatch text={log.vehicleId} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-right text-sm lg:text-base font-bold text-on-surface font-mono">
                                  <HighlightMatch text={(log.volume || 0).toLocaleString()} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 lg:px-6 py-4 text-left text-xs lg:text-sm font-bold text-on-surface-dim font-mono">
                                  {log.timestampStart ? formatTime(log.timestampStart) : '--:--'} / {log.timestampFinalEnd ? formatTime(log.timestampFinalEnd) : '--:--'}
                              </td>
                            </>
                          )}

                          {/* TOTALIZER_READINGS View */}
                          {selectedLogType === 'TOTALIZER_READINGS' && (
                            <>
                              <td className="px-5 py-4 text-xs lg:text-sm font-bold text-on-surface-dim font-mono uppercase whitespace-nowrap">
                                  <HighlightMatch text={getDisplayOperationalDate(log)} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 py-4 text-xs lg:text-sm font-bold text-on-surface uppercase tracking-wide">
                                  <HighlightMatch text={log.airline || log.flightNumber || log.co || 'N/A'} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 py-4 text-xs lg:text-sm font-bold text-primary font-mono uppercase">
                                  <HighlightMatch text={log.vehicleId || 'N/A'} tokens={highlightTokens} />
                              </td>
                              <td className="px-5 py-4 text-right text-xs lg:text-sm font-bold text-on-surface font-mono">
                                  {log.meterOpen !== undefined && log.meterOpen !== null ? log.meterOpen.toLocaleString() : 'N/A'}
                              </td>
                              <td className="px-5 py-4 text-right text-xs lg:text-sm font-bold text-on-surface font-mono">
                                  {log.meterClose !== undefined && log.meterClose !== null ? log.meterClose.toLocaleString() : (log.meterOpen !== undefined && log.volume ? (log.meterOpen + log.volume).toLocaleString() : 'N/A')}
                              </td>
                              <td className="px-5 py-4 text-right text-sm lg:text-base font-bold text-primary font-mono">
                                  {(log.volume || 0).toLocaleString()} L
                              </td>
                              <td className="px-5 py-4 text-left font-mono text-xs lg:text-sm">
                                  {renderTicketCell(log.deliveryNumber)}
                              </td>
                              <td className="px-5 py-4 text-left text-xs lg:text-sm font-bold text-on-surface-dim uppercase tracking-wide">
                                  {log.officer || log.operatorName || (log as any).tacticalOperator || operatorName || 'N/A'}
                              </td>
                            </>
                          )}

                           {/* Edit / Details Action Cell (always the last column) */}
                           <td className="px-5 lg:px-6 py-4 text-right">
                             <div className="flex items-center justify-end gap-2.5">
                               <button
                                 type="button"
                                 onClick={(e) => {
                                   e.stopPropagation();
                                   openPrintInvoice(log, user);
                                 }}
                                 className="p-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 transition-all active:scale-95 cursor-pointer"
                                 title="View / Print Jet A-1 Delivery Invoice"
                               >
                                 <FileText className="w-3.5 h-3.5" />
                               </button>
                               <button
                                 type="button"
                                 onClick={(e) => {
                                   e.stopPropagation();
                                   shareInvoice(log, user);
                                 }}
                                 className="p-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 transition-all active:scale-95 cursor-pointer"
                                 title="Share / Download PDF Invoice"
                               >
                                 <Share2 className="w-3.5 h-3.5" />
                               </button>
                               {canEditLog(log) ? (
                                 <button 
                                   onClick={(e) => {
                                     e.stopPropagation();
                                     setEditingLog(log);
                                     const logType = resolveLogType(log);
                                     const primaryDate = getLocalDatePart(log.timestampStart || log.timestampArrived || log.timestampPosition || log.timestampInitialEnd || log.operationalDate) || serverTimeService.getServerDate();
                                     
                                     // Parse ground and marine fields
                                     const groundData = parseGroundLog(log);
                                     const marineData = parseMarineLog(log);
                                     const seaplaneOp = logType === 'SEAPLANE' ? (log.airline || (log.flightNumber || '').replace('SEAPLANE-', '') || 'TMA') : 'TMA';
                                     const seaplanePump = logType === 'SEAPLANE' ? (log.vehicleId || (log.aircraftReg || '').replace('PUMP-', '') || 'SCADA') : '';
                                     const seaplaneOfficerVal = (log as any).officer || ((log as any).co !== seaplaneOp ? (log as any).co : '') || (log as any).tacticalOperator || '';

                                     setEditForm({
                                       flightNumber: log.flightNumber || '',
                                       aircraftReg: log.aircraftReg || '',
                                       aircraftType: log.aircraftType || '',
                                       stand: log.stand || '',
                                       deliveryNumber: logType === 'BRIDGING' ? (log.deliveryNumber || '') : (log.deliveryNumber ? log.deliveryNumber.replace('MLE-', '') : ''),
                                       volume: log.volume || 0,
                                       meterOpen: log.meterOpen || 0,
                                       meterClose: log.meterClose || 0,
                                       remarks: cleanRemarks(log.remarks),
                                       date: primaryDate,
                                       std: log.std || '',
                                       tobt: log.tobt || '',
                                       frtAirline: log.frtAirline || '',
                                       frtAocc: log.frtAocc || '',
                                       frtFor: log.frtFor || '',
                                       timeArrived: getLocalTimePart(log.timestampArrived),
                                       timePosition: getLocalTimePart(log.timestampPosition),
                                       timeStart: getLocalTimePart(log.timestampStart),
                                       timeInitialEnd: getLocalTimePart(log.timestampInitialEnd),
                                       timeFinalStart: getLocalTimePart(log.timestampFinalStart),
                                       timeFinalEnd: getLocalTimePart(log.timestampFinalEnd),
                                       timeClearance: getLocalTimePart(log.timestampClearance),
                                       timeEnd: getLocalTimePart(log.timestampFinalEnd || log.timestampInitialEnd),
                                       isDomestic: log.isDomestic ?? false,
                                       intDom: log.intDom || (log.isDomestic ? 'DOM' : 'INT'),

                                       // Seaplane specific
                                       seaplaneOperator: seaplaneOp,
                                       seaplanePumpId: seaplanePump,
                                       seaplaneCo: seaplaneOfficerVal,

                                       // Marine specific
                                       marineVesselName: marineData.vesselName || '',
                                       marineRefuellerId: log.vehicleId || '',
                                       marineSupervisor: marineData.supervisor || '',
                                       marineOperatorId: log.operatorId || '',
                                       marineVisualCheck: log.appearanceCheck ?? true,
                                       marineWaterCheck: log.waterCheck ?? true,

                                       // Filling Station specific
                                       fillingStation: groundData.station.includes('Landside') ? 'LFS' : 'AFS',
                                       fillingFuelType: groundData.fuelType || 'Diesel',
                                       fillingVehicleReg: log.aircraftReg || '',
                                       fillingDriverName: groundData.account || '',
                                       fillingPaymentMode: groundData.paymentMode || 'Credit',
                                       fillingReceivedBy: groundData.receivedBy || '',
                                       fillingEquipmentName: groundData.equipmentName || '',

                                       // Bridging specific
                                       bridgingSourceTankId: log.aircraftReg || '',
                                       bridgingVehicleId: log.vehicleId || '',
                                       bridgingVisualCheck: (log as any).visualCheckPassed ?? true,
                                       bridgingCwdCheck: (log as any).cwdCheckPassed ?? true,
                                       bridgingDensity: (log as any).density || 0,
                                       bridgingTemperature: (log as any).temperature || 0,
                                       bridgingOperatorId: log.operatorId || '',
                                       bridgingSupervisor: (log as any).co || ''
                                     });
                                   }} 
                                   className="p-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 transition-all active:scale-95 cursor-pointer"
                                   title="Edit Operational Log"
                                 >
                                   <Pencil className="w-3.5 h-3.5" />
                                 </button>
                               ) : (
                                <button 
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedLogId(isExpanded ? null : log.id);
                                  }}
                                  className="text-[10px] font-black text-primary hover:text-on-surface uppercase tracking-[0.3em] transition-all cursor-pointer"
                                >
                                  {isExpanded ? 'HIDE' : 'DETAILS'}
                                </button>
                              )}
                             </div>
</td>
                        </tr>
                        {isExpanded && (
                           <tr className="bg-surface-dim/30 border-b border-outline">
                              <td colSpan={colSpanCount} className="px-10 py-6">
                                 {/* Into-Plane details */}
                                 {selectedLogType === 'FLIGHT' && (() => {
                                    const isCancelledDelivery =
                                      String(log.intDom || '').toUpperCase() === 'VOID' ||
                                      String(log.airline || log.co || '').toUpperCase().includes('CANCELLED DELIVERY');
                                    if (isCancelledDelivery) {
                                      return (
                                        <div className="flex flex-col gap-1 animate-in fade-in duration-300">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Officer</span>
                                          <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{officerName}</span>
                                        </div>
                                      );
                                    }
                                    return (
                                      <div className="space-y-6 animate-in fade-in duration-300">
                                        {/* Schedule & Fuel Request Times */}
                                        <div className="bg-surface-lowest/60 border border-outline/60 rounded-2xl p-4">
                                          <span className="block text-[8px] font-black text-primary uppercase tracking-[0.2em] mb-3">
                                            Departure & Fuel Request Timings (FRT)
                                          </span>
                                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">STD</span>
                                              <span className="text-[11px] font-mono font-bold text-warning">{log.std || 'N/A'}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">TOBT</span>
                                              <span className="text-[11px] font-mono font-bold text-primary">{log.tobt || 'N/A'}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">FRT Airline</span>
                                              <span className="text-[11px] font-mono text-on-surface">{log.frtAirline || 'N/A'}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">FRT AOCC</span>
                                              <span className="text-[11px] font-mono text-on-surface">{log.frtAocc || 'N/A'}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">FRT For</span>
                                              <span className="text-[11px] font-mono font-bold text-primary">{log.frtFor || 'N/A'}</span>
                                            </div>
                                          </div>
                                        </div>

                                        {/* Granular Operational Timings */}
                                        <div className="bg-surface-lowest/60 border border-outline/60 rounded-2xl p-4">
                                          <span className="block text-[8px] font-black text-primary uppercase tracking-[0.2em] mb-3">
                                            Refuelling Milestone Timings
                                          </span>
                                          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-4">
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Arrived</span>
                                              <span className="text-[11px] font-mono text-on-surface">{formatTime(log.timestampArrived)}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Positioned</span>
                                              <span className="text-[11px] font-mono text-on-surface">{formatTime(log.timestampPosition)}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Initial Set</span>
                                              <span className="text-[11px] font-mono text-success font-bold">{formatTime(log.timestampStart)}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Initial End</span>
                                              <span className="text-[11px] font-mono text-on-surface">{formatTime(log.timestampInitialEnd)}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Final Set</span>
                                              <span className="text-[11px] font-mono text-on-surface">{formatTime(log.timestampFinalStart)}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Final End</span>
                                              <span className="text-[11px] font-mono text-error font-bold">{formatTime(log.timestampFinalEnd)}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Fuel End</span>
                                              <span className="text-[11px] font-mono text-error font-bold">{formatTime(log.timestampFinalEnd || log.timestampInitialEnd)}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Clearance</span>
                                              <span className="text-[11px] font-mono text-primary font-bold">{formatTime(log.timestampClearance)}</span>
                                            </div>
                                          </div>
                                        </div>

                                        {/* Metering, Stand & Personnel Details */}
                                        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Airline / Customer</span>
                                            <span className="text-[11px] font-black text-primary uppercase tracking-widest">{log.co || log.airline || 'N/A'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Payment Type</span>
                                            <span className="text-[11px] font-black text-warning uppercase tracking-widest">{log.paymentType || 'CREDIT'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Pit Number</span>
                                            <span className="text-[11px] font-mono text-on-surface">{log.pitNumber || 'N/A'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Stand</span>
                                            <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{log.stand || 'N/A'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Opening Meter</span>
                                            <span className="text-[11px] font-mono text-on-surface">{log.meterOpen !== undefined && log.meterOpen !== null ? log.meterOpen.toLocaleString() : 'N/A'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Closing Meter</span>
                                            <span className="text-[11px] font-mono text-on-surface">{log.meterClose !== undefined && log.meterClose !== null ? log.meterClose.toLocaleString() : (log.meterOpen !== undefined && log.volume ? (log.meterOpen + log.volume).toLocaleString() : 'N/A')}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Pressure (PSI)</span>
                                            <span className="text-[11px] font-mono text-on-surface">{log.psi !== undefined && log.psi !== null ? log.psi : 'N/A'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Flow Rate (LPM)</span>
                                            <span className="text-[11px] font-mono text-on-surface">{log.lpm !== undefined && log.lpm !== null ? log.lpm : 'N/A'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Officer</span>
                                            <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{officerName}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">RF Operator</span>
                                            <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{log.tacticalOperator || '-'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Operator Name</span>
                                            <span className="text-[11px] font-black text-primary uppercase tracking-widest">{log.operatorName || '-'}</span>
                                          </div>
                                          <div className="flex flex-col gap-1">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">QC Compliance</span>
                                            <span className="text-[11px] font-black text-success uppercase tracking-widest">
                                              P:{log.panelCheck ? 'PASS' : 'FAIL'} | WAC:{log.walkAroundCheck ? 'PASS' : 'FAIL'} | A:{log.appearanceCheck ? 'PASS' : 'FAIL'} | CWD:{log.waterCheck ? 'PASS' : 'FAIL'}
                                            </span>
                                          </div>
                                          <div className="flex flex-col gap-1 col-span-2 md:col-span-4">
                                            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Remarks</span>
                                            <span className="text-[11px] text-on-surface opacity-80">{cleanRemarks(log.remarks) || 'No operational remarks.'}</span>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })()}

                                 {/* Seaplane details */}
                                 {selectedLogType === 'SEAPLANE' && (
                                    <div className="grid grid-cols-2 md:grid-cols-5 gap-6 animate-in fade-in duration-300">
                                       <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">RF Operator</span>
                                          <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{log.tacticalOperator || 'N/A'}</span>
                                       </div>
                                       <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Infrastructure Registry</span>
                                          <span className="text-[11px] font-mono text-on-surface">PUMP-{pumpId}</span>
                                       </div>
                                       <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Airline / Customer</span>
                                          <span className="text-[11px] font-black text-primary uppercase tracking-widest">{customerName}</span>
                                       </div>
                                       <div className="flex flex-col gap-1">
                                           <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Verifying Officer Name</span>
                                           <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{officerName}</span>
                                       </div>
                                       <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Pumping Window</span>
                                          <span className="text-[11px] font-mono text-on-surface">08:00 - 16:00</span>
                                       </div>
                                       <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Database Sync Time</span>
                                          <span className="text-[11px] font-mono text-on-surface">{log.timestampClearance ? new Date(log.timestampClearance).toLocaleString() : 'N/A'}</span>
                                       </div>
                                       <div className="flex flex-col gap-1 col-span-2 md:col-span-5">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Remarks</span>
                                          <span className="text-[11px] text-on-surface opacity-80">{cleanRemarks(log.remarks) || 'No operational remarks.'}</span>
                                       </div>
                                    </div>
                                 )}

                                 {/* Filling Station details */}
                                 {selectedLogType === 'FILLING_STATION' && (
                                   <div className="grid grid-cols-2 md:grid-cols-4 gap-6 animate-in fade-in duration-300">
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Station Location</span>
                                         <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{groundData.station}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Product Delivered</span>
                                         <span className="text-[11px] font-black text-primary uppercase tracking-widest">{groundData.fuelType}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">On account of</span>
                                         <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{groundData.account}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Payment Mode</span>
                                         <span className="text-[11px] font-black text-success uppercase tracking-widest">{groundData.paymentMode}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Received By</span>
                                         <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{groundData.receivedBy}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Equipment Reference</span>
                                         <span className="text-[11px] text-on-surface font-bold">{groundData.equipmentName}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Recorded By</span>
                                         <span className="text-[11px] text-on-surface font-bold">{operatorName}</span>
                                      </div>
                                      <div className="flex flex-col gap-1 col-span-2 md:col-span-4">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Remarks</span>
                                         <span className="text-[11px] text-on-surface opacity-80">{log.remarks || 'No operational remarks.'}</span>
                                      </div>
                                   </div>
                                 )}

                                 {/* Marine details */}
                                 {selectedLogType === 'MARINE' && (
                                   <div className="grid grid-cols-2 md:grid-cols-4 gap-6 animate-in fade-in duration-300">
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Opening Meter</span>
                                         <span className="text-[11px] font-mono text-on-surface">{(log.meterOpen || 0).toLocaleString()} L</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Closing Meter</span>
                                         <span className="text-[11px] font-mono text-on-surface">{(log.meterClose || 0).toLocaleString()} L</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">QC Visual check</span>
                                         <span className={`text-[11px] font-black uppercase tracking-widest ${log.appearanceCheck ? 'text-success' : 'text-error'}`}>{log.appearanceCheck ? 'PASS' : 'FAIL'}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">QC Water verification</span>
                                         <span className={`text-[11px] font-black uppercase tracking-widest ${log.waterCheck ? 'text-success' : 'text-error'}`}>{log.waterCheck ? 'PASS' : 'FAIL'}</span>
                                      </div>
                                      <div className="flex flex-col gap-1 col-span-2 md:col-span-4">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Remarks</span>
                                         <span className="text-[11px] text-on-surface opacity-80">{log.remarks || 'No operational remarks.'}</span>
                                      </div>
                                   </div>
                                 )}

                                 {/* Internal Sales details */}
                                 {selectedLogType === 'INTERNAL_SALES' && (() => {
                                    const isale = flightLogToInternalSale(log);
                                    return (
                                      <div className="grid grid-cols-2 md:grid-cols-4 gap-6 animate-in fade-in duration-300">
                                        <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Customer</span>
                                          <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{isale.customerName}</span>
                                        </div>
                                        <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Department</span>
                                          <span className="text-[11px] font-black text-primary uppercase tracking-widest">{isale.department}</span>
                                        </div>
                                        <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Fuel Grade / Station</span>
                                          <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{formatFuelTypeLabel(isale.fuelType)} ({isale.sourceStation || '-'})</span>
                                        </div>
                                        <div className="flex flex-col gap-1">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Equipment / Operator</span>
                                          <span className="text-[11px] font-mono text-on-surface uppercase">{isale.equipmentId || '-'} / {isale.eqOperator || '-'}</span>
                                        </div>
                                        <div className="flex flex-col gap-1 col-span-2 md:col-span-4">
                                          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Remarks</span>
                                          <span className="text-[11px] text-on-surface opacity-80">{isale.remarks || 'No additional remarks.'}</span>
                                        </div>
                                      </div>
                                    );
                                 })()}

                                 {/* Bridging details */}
                                 {selectedLogType === 'BRIDGING' && (
                                   <div className="grid grid-cols-2 md:grid-cols-4 gap-6 animate-in fade-in duration-300">
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Source Tank</span>
                                         <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{log.aircraftReg /* sourceTankId */}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Target Refueller</span>
                                         <span className="text-[11px] font-mono text-on-surface">{log.vehicleId}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Start Time</span>
                                         <span className="text-[11px] font-mono text-on-surface">{formatTime(log.timestampStart)}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">End Time</span>
                                         <span className="text-[11px] font-mono text-on-surface">{formatTime(log.timestampFinalEnd)}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">QC Visual Check</span>
                                         <span className={`text-[11px] font-black uppercase tracking-widest ${(log as any).visualCheckPassed ? 'text-success' : 'text-error'}`}>{(log as any).visualCheckPassed ? 'PASS' : 'FAIL'}</span>
                                      </div>
                                      <div className="flex flex-col gap-1">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">QC CWD Check</span>
                                         <span className={`text-[11px] font-black uppercase tracking-widest ${(log as any).cwdCheckPassed ? 'text-success' : 'text-error'}`}>{(log as any).cwdCheckPassed ? 'PASS' : 'FAIL'}</span>
                                      </div>
                                      {(log as any).density !== undefined && (
                                        <div className="flex flex-col gap-1">
                                           <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Observed Density</span>
                                           <span className="text-[11px] font-mono text-on-surface">{(log as any).density} kg/L</span>
                                        </div>
                                      )}
                                      {(log as any).temperature !== undefined && (
                                        <div className="flex flex-col gap-1">
                                           <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Observed Temperature</span>
                                           <span className="text-[11px] font-mono text-on-surface">{(log as any).temperature} °C</span>
                                        </div>
                                      )}
                                      <div className="flex flex-col gap-1 col-span-2 md:col-span-4">
                                         <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Recorded Operator / Supervisor</span>
                                         <span className="text-[11px] font-black text-on-surface uppercase tracking-widest">{log.operatorId}</span>
                                      </div>
                                   </div>
                                 )}
                              </td>
                           </tr>
                        )}
                        </React.Fragment>
                      );
                  })
                )}</tbody>
             </table>
             {/* Pagination Controls */}
             {(() => {
               const activeCount = selectedLogType === 'SHIPMENTS' ? shipmentArchiveRecords.length : totalCount;
               const activeTotalPages = Math.max(1, Math.ceil(activeCount / pageSize));
               return (
             <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-6 py-4 bg-surface-dim/30 border-t border-outline shrink-0">
               <p className="text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider">
                 Showing <span className="text-primary">{activeCount > 0 ? Math.min(activeCount, (currentPage - 1) * pageSize + 1) : 0}</span> to{' '}
                 <span className="text-primary">{Math.min(activeCount, currentPage * pageSize)}</span> of{' '}
                 <span className="text-primary">{activeCount.toLocaleString()}</span> entries
               </p>
               <div className="flex items-center gap-2">
                 <div className="flex items-center gap-2 mr-4">
                   <span className="text-[10px] font-bold text-on-surface-dim uppercase tracking-wider opacity-70">Rows per page:</span>
                   <select
                     value={pageSize}
                     onChange={(e) => {
                       setPageSize(Number(e.target.value));
                       setCurrentPage(1);
                     }}
                     className="bg-surface-container border border-outline rounded-lg py-1 px-2 text-xs font-bold text-on-surface cursor-pointer focus:border-primary outline-none"
                   >
                     {[25, 50, 100, 250].map((size) => (
                       <option key={size} value={size}>
                         {size}
                       </option>
                     ))}
                   </select>
                 </div>

                 <button
                   onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                   disabled={currentPage === 1 || loading || selectedLogType === 'SHIPMENTS'}
                   className="px-3 py-1.5 rounded-lg border border-outline bg-surface-container-low text-xs font-bold text-on-surface uppercase tracking-wider hover:border-primary hover:text-primary transition-all disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:border-outline disabled:hover:text-on-surface"
                 >
                   Prev
                 </button>
                 <span className="text-xs font-bold text-on-surface font-mono px-2">
                   PAGE {selectedLogType === 'SHIPMENTS' ? 1 : currentPage} OF {activeTotalPages}
                 </span>
                 <button
                   onClick={() => setCurrentPage(prev => Math.min(activeTotalPages, prev + 1))}
                   disabled={currentPage >= activeTotalPages || loading || selectedLogType === 'SHIPMENTS'}
                   className="px-3 py-1.5 rounded-lg border border-outline bg-surface-container-low text-xs font-bold text-on-surface uppercase tracking-wider hover:border-primary hover:text-primary transition-all disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:border-outline disabled:hover:text-on-surface"
                 >
                   Next
                 </button>
               </div>
             </div>
               );
             })()}
           </div>
         )}
      </div>

      {/* Edit Modal */}
      {editingLog && createPortal(
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-surface-container rounded-[24px] sm:rounded-[32px] border border-outline shadow-2xl relative max-w-2xl w-full max-h-[95vh] sm:max-h-[90dvh] my-auto flex flex-col overflow-hidden animate-in zoom-in-95 duration-300">
            {/* Header: fixed/sticky */}
            <div className="p-5 sm:p-8 pb-4 border-b border-outline relative shrink-0">
              <button 
                onClick={() => setEditingLog(null)}
                className="absolute top-5 right-5 p-2 rounded-xl bg-surface-dim text-on-surface hover:bg-error/10 hover:text-error transition-all"
              >
                <X className="w-5 h-5" />
              </button>
              <h3 className="headline-sm text-on-surface mb-1 tracking-tighter">Edit Operational Log</h3>
              <p className="text-[11px] font-black text-primary uppercase tracking-[0.2em]">Modify details for Ticket: {editingLog.deliveryNumber ? editingLog.deliveryNumber.replace('MLE-', '') : 'XXXXXX'}</p>
            </div>

            {/* Content: Scrollable */}
            <div className="p-5 sm:p-8 pt-4 overflow-y-auto space-y-6 flex-1">
              {editError && (
                <div className="p-4 bg-error/10 border border-error/30 rounded-2xl flex items-center gap-3 text-error text-xs font-bold animate-in fade-in">
                  <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                  <span>{editError}</span>
                </div>
              )}
              {resolveLogType(editingLog) === 'FLIGHT' && (
                <>
                  {/* Flight Info Grid */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Flight & Aircraft Details</h4>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Flight Number</label>
                        <input 
                          type="text"
                          value={editForm.flightNumber}
                          onChange={e => setEditForm({...editForm, flightNumber: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Category</label>
                        <select 
                          value={editForm.intDom || (editForm.isDomestic ? 'DOM' : 'INT')}
                          onChange={e => {
                            const val = e.target.value;
                            setEditForm({
                              ...editForm,
                              intDom: val,
                              isDomestic: val === 'DOM'
                            });
                          }}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none cursor-pointer"
                        >
                          <option value="INT">INT</option>
                          <option value="DOM">DOM</option>
                          <option value="SEA">SEA</option>
                          <option value="VOID">VOID</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Aircraft Reg</label>
                        <input 
                          type="text"
                          value={editForm.aircraftReg}
                          onChange={e => setEditForm({...editForm, aircraftReg: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Aircraft Type</label>
                        <input 
                          type="text"
                          value={editForm.aircraftType}
                          onChange={e => setEditForm({...editForm, aircraftType: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Stand</label>
                        <input 
                          type="text"
                          value={editForm.stand}
                          onChange={e => setEditForm({...editForm, stand: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Delivery & Volumetrics */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Delivery & Meter Readings</h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Ticket Number</label>
                        <div className="relative">
                          <input 
                            type="text"
                            maxLength={6}
                            value={editForm.deliveryNumber}
                            onChange={e => {
                              const val = e.target.value.replace(/\D/g, '');
                              setEditForm({...editForm, deliveryNumber: val});
                            }}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-error font-mono text-[12px] font-black focus:border-primary outline-none"
                            placeholder="000000"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Volume (Liters)</label>
                        <input 
                          type="number"
                          value={editForm.volume}
                          onChange={e => setEditForm({...editForm, volume: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Meter Open</label>
                        <input 
                          type="number"
                          value={editForm.meterOpen}
                          onChange={e => setEditForm({...editForm, meterOpen: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Meter Close</label>
                        <input 
                          type="number"
                          value={editForm.meterClose}
                          onChange={e => setEditForm({...editForm, meterClose: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Date & Timings */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Operation Timing Specifications</h4>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Operation Date</label>
                        <div className="relative">
                           <input 
                             type="date"
                             value={editForm.date}
                             onChange={e => setEditForm({...editForm, date: e.target.value})}
                             onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {} }}
                             className="w-full pl-10 pr-4 py-2 bg-surface-lowest border border-outline rounded-xl text-on-surface text-[12px] font-bold focus:border-primary outline-none cursor-pointer"
                           />
                           <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                        </div>
                      </div>
                      
                      {/* Flight Departure & Fuel Request Timings */}
                      <div className="p-4 bg-surface-dim/40 rounded-2xl border border-outline space-y-3">
                        <span className="block text-[9px] font-black text-primary uppercase tracking-widest">
                          Departure & Fuel Request Timings (FRT)
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                          <div>
                            <label className="block text-[8px] font-black text-warning uppercase tracking-wider mb-1">STD</label>
                            <ManualTimeInput
                              value={editForm.std}
                              onChange={val => setEditForm({...editForm, std: val})}
                              className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[8px] font-black text-amber-500 uppercase tracking-wider mb-1">TOBT</label>
                            <ManualTimeInput
                              value={editForm.tobt}
                              onChange={val => setEditForm({...editForm, tobt: val})}
                              className="w-full bg-surface-lowest border border-amber-500/30 rounded-xl px-2.5 py-1.5 text-amber-400 text-[11px] font-mono font-bold focus:border-amber-500 outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-wider mb-1 opacity-70">FRT Airline</label>
                            <ManualTimeInput
                              value={editForm.frtAirline}
                              onChange={val => setEditForm({...editForm, frtAirline: val})}
                              className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-wider mb-1 opacity-70">FRT AOCC</label>
                            <ManualTimeInput
                              value={editForm.frtAocc}
                              onChange={val => setEditForm({...editForm, frtAocc: val})}
                              className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-wider mb-1 opacity-70">FRT For</label>
                            <ManualTimeInput
                              value={editForm.frtFor}
                              onChange={val => setEditForm({...editForm, frtFor: val})}
                              className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                            />
                          </div>
                        </div>
                      </div>
                      
                      {/* Operational Timestamps */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-widest mb-1">Arrived</label>
                          <ManualTimeInput
                            value={editForm.timeArrived}
                            onChange={val => setEditForm({...editForm, timeArrived: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-widest mb-1">Positioned</label>
                          <ManualTimeInput
                            value={editForm.timePosition}
                            onChange={val => setEditForm({...editForm, timePosition: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-widest mb-1">Initial Set (Start)</label>
                          <ManualTimeInput
                            value={editForm.timeStart}
                            onChange={val => setEditForm({...editForm, timeStart: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-[11px] font-mono font-bold focus:border-primary outline-none text-success"
                          />
                        </div>
                        <div>
                          <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-widest mb-1">Initial End</label>
                          <ManualTimeInput
                            value={editForm.timeInitialEnd || editForm.timeEnd}
                            onChange={val => setEditForm({...editForm, timeInitialEnd: val, timeEnd: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-widest mb-1">Final Set (Top-Up)</label>
                          <ManualTimeInput
                            value={editForm.timeFinalStart}
                            onChange={val => setEditForm({...editForm, timeFinalStart: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-on-surface text-[11px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-widest mb-1">Final End (Top-Up)</label>
                          <ManualTimeInput
                            value={editForm.timeFinalEnd}
                            onChange={val => setEditForm({...editForm, timeFinalEnd: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-[11px] font-mono font-bold focus:border-primary outline-none text-error"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-[8px] font-black text-on-surface-dim uppercase tracking-widest mb-1">Clearance Time</label>
                          <ManualTimeInput
                            value={editForm.timeClearance}
                            onChange={val => setEditForm({...editForm, timeClearance: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-2.5 py-1.5 text-[11px] font-mono font-bold focus:border-primary outline-none text-primary"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Operational Remarks */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Operational Remarks</h4>
                    <textarea 
                      value={editForm.remarks}
                      onChange={e => setEditForm({...editForm, remarks: e.target.value})}
                      rows={2}
                      className="w-full bg-surface-lowest border border-outline rounded-xl px-4 py-3 text-on-surface text-[12px] font-bold focus:border-primary outline-none resize-none"
                      placeholder="Enter any additional operational remarks..."
                    />
                  </div>
                </>
              )}

              {resolveLogType(editingLog) === 'SEAPLANE' && (
                <>
                  {/* Seaplane Details */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Seaplane & Dock Details</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Operator</label>
                        <select 
                          value={editForm.seaplaneOperator}
                          onChange={e => setEditForm({...editForm, seaplaneOperator: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        >
                          <option value="TRANS MALDIVIAN AIRWAYS">TRANS MALDIVIAN AIRWAYS</option>
                          <option value="(SEAPLANE) ISLAND AVIATION SERVICES">ISLAND AVIATION SERVICES</option>
                          <option value="(SEAPLANE) MANTA AIR">MANTA AIR</option>
                          <option value="VILLA AIR SEAPLANES">VILLA AIR SEAPLANES</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Dispenser / Pump ID</label>
                        <input 
                          type="text"
                          value={editForm.seaplanePumpId}
                          onChange={e => setEditForm({...editForm, seaplanePumpId: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Verifying Officer Name</label>
                        <select 
                          value={editForm.seaplaneCo || ''}
                          onChange={e => setEditForm({...editForm, seaplaneCo: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none cursor-pointer"
                        >
                          <option value="">SELECT OFFICER...</option>
                          {(activeOfficers.length > 0 ? activeOfficers : staff || []).map(off => (
                            <option key={off.id} value={off.name}>{off.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Volumetrics */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Delivery Details</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Ticket Number</label>
                        <input 
                          type="text"
                          maxLength={6}
                          value={editForm.deliveryNumber}
                          onChange={e => setEditForm({...editForm, deliveryNumber: e.target.value.replace(/\D/g, '')})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-error font-mono text-[12px] font-black focus:border-primary outline-none"
                          placeholder="000000"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Total Volume (Liters)</label>
                        <input 
                          type="number"
                          value={editForm.volume}
                          onChange={e => setEditForm({...editForm, volume: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Timings */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Operation Timings</h4>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Operation Date</label>
                        <div className="relative">
                          <input 
                            type="date"
                            value={editForm.date}
                            onChange={e => setEditForm({...editForm, date: e.target.value})}
                            className="w-full pl-10 pr-4 py-2 bg-surface-lowest border border-outline rounded-xl text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          />
                          <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Start Time</label>
                          <ManualTimeInput
                            value={editForm.timeStart}
                            onChange={val => setEditForm({...editForm, timeStart: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">End Time</label>
                          <ManualTimeInput
                            value={editForm.timeEnd}
                            onChange={val => setEditForm({...editForm, timeEnd: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {resolveLogType(editingLog) === 'MARINE' && (
                <>
                  {/* Marine Assignment */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Vessel & Asset Assignment</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Vessel Name</label>
                        <input 
                          type="text"
                          value={editForm.marineVesselName}
                          onChange={e => setEditForm({...editForm, marineVesselName: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Refueller ID</label>
                        <input 
                          type="text"
                          value={editForm.marineRefuellerId}
                          onChange={e => setEditForm({...editForm, marineRefuellerId: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Volumetrics */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Delivery & Metering</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Ticket Number</label>
                        <input 
                          type="text"
                          maxLength={6}
                          value={editForm.deliveryNumber}
                          onChange={e => setEditForm({...editForm, deliveryNumber: e.target.value.replace(/\D/g, '')})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-error font-mono text-[12px] font-black focus:border-primary outline-none"
                          placeholder="000000"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Volume (Liters)</label>
                        <input 
                          type="number"
                          value={editForm.volume}
                          onChange={e => setEditForm({...editForm, volume: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Meter Open</label>
                        <input 
                          type="number"
                          value={editForm.volume ? editForm.meterOpen : 0}
                          onChange={e => setEditForm({...editForm, meterOpen: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Meter Close</label>
                        <input 
                          type="number"
                          value={editForm.volume ? editForm.meterClose : 0}
                          onChange={e => setEditForm({...editForm, meterClose: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* QC Checks */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Quality Control Checks</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <label className="flex items-center space-x-3 bg-surface-lowest border border-outline rounded-xl p-3 cursor-pointer hover:border-primary transition-all">
                        <input 
                          type="checkbox"
                          checked={editForm.marineVisualCheck}
                          onChange={e => setEditForm({...editForm, marineVisualCheck: e.target.checked})}
                          className="w-4 h-4 rounded text-primary focus:ring-primary border-outline bg-surface-dim"
                        />
                        <span className="text-[12px] font-bold text-on-surface uppercase tracking-wider">QC Visual Check Pass</span>
                      </label>
                      <label className="flex items-center space-x-3 bg-surface-lowest border border-outline rounded-xl p-3 cursor-pointer hover:border-primary transition-all">
                        <input 
                          type="checkbox"
                          checked={editForm.marineWaterCheck}
                          onChange={e => setEditForm({...editForm, marineWaterCheck: e.target.checked})}
                          className="w-4 h-4 rounded text-primary focus:ring-primary border-outline bg-surface-dim"
                        />
                        <span className="text-[12px] font-bold text-on-surface uppercase tracking-wider">QC Water Check Pass</span>
                      </label>
                    </div>
                  </div>

                  {/* Timings */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Operation Timings</h4>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Operation Date</label>
                        <div className="relative">
                          <input 
                            type="date"
                            value={editForm.date}
                            onChange={e => setEditForm({...editForm, date: e.target.value})}
                            className="w-full pl-10 pr-4 py-2 bg-surface-lowest border border-outline rounded-xl text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          />
                          <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Start Time</label>
                          <ManualTimeInput
                            value={editForm.timeStart}
                            onChange={val => setEditForm({...editForm, timeStart: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">End Time</label>
                          <ManualTimeInput
                            value={editForm.timeEnd}
                            onChange={val => setEditForm({...editForm, timeEnd: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Personnel Involved */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Personnel Involved</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Supervisor</label>
                        <input 
                          type="text"
                          value={editForm.marineSupervisor}
                          onChange={e => setEditForm({...editForm, marineSupervisor: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          placeholder="Supervisor Name"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Transfer Operator Name</label>
                        <select 
                          value={editForm.marineOperatorId}
                          onChange={e => setEditForm({...editForm, marineOperatorId: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        >
                          <option value="">SELECT OPERATOR...</option>
                          {(staff || []).map(op => (
                            <option key={op.id} value={op.name}>{op.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {resolveLogType(editingLog) === 'FILLING_STATION' && (
                <>
                  {/* Station & Product */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Station & Product Details</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Station</label>
                        <select 
                          value={editForm.fillingStation}
                          onChange={e => setEditForm({...editForm, fillingStation: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        >
                          <option value="LFS">LANDSIDE (LFS)</option>
                          <option value="AFS">AIRSIDE (AFS)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Fuel Type</label>
                        <select 
                          value={editForm.fillingFuelType}
                          onChange={e => setEditForm({...editForm, fillingFuelType: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        >
                          <option value="Diesel">DIESEL</option>
                          <option value="Petrol">PETROL</option>
                          <option value="Lube Oil">LUBE OIL</option>
                          <option value="Internal">INTERNAL</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Vehicle Reg</label>
                        <input 
                          type="text"
                          value={editForm.fillingVehicleReg}
                          onChange={e => setEditForm({...editForm, fillingVehicleReg: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Transaction Details */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Transaction Details</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Invoice Number</label>
                        <input 
                          type="text"
                          maxLength={6}
                          value={editForm.deliveryNumber}
                          onChange={e => setEditForm({...editForm, deliveryNumber: e.target.value.replace(/\D/g, '')})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-error font-mono text-[12px] font-black focus:border-primary outline-none"
                          placeholder="000000"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Driver / On Account Of</label>
                        <input 
                          type="text"
                          value={editForm.fillingDriverName}
                          onChange={e => setEditForm({...editForm, fillingDriverName: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          placeholder="Driver Name"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Total Volume (Liters)</label>
                        <input 
                          type="number"
                          value={editForm.volume}
                          onChange={e => setEditForm({...editForm, volume: e.target.valueAsNumber || 0})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Logistics & Accounting */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Logistics & Accounting</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Payment Mode</label>
                        <select 
                          value={editForm.fillingPaymentMode}
                          onChange={e => setEditForm({...editForm, fillingPaymentMode: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        >
                          <option value="Credit">CREDIT</option>
                          <option value="Cash">CASH</option>
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Received By</label>
                        <input 
                          type="text"
                          value={editForm.fillingReceivedBy}
                          onChange={e => setEditForm({...editForm, fillingReceivedBy: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          placeholder="Recipient Name"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Equipment</label>
                        <input 
                          type="text"
                          value={editForm.fillingEquipmentName}
                          onChange={e => setEditForm({...editForm, fillingEquipmentName: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          placeholder="Equipment Name"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Timing */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Timing Details</h4>
                    <div>
                      <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Operation Date</label>
                      <div className="relative">
                        <input 
                          type="date"
                          value={editForm.date}
                          onChange={e => setEditForm({...editForm, date: e.target.value})}
                          className="w-full pl-10 pr-4 py-2 bg-surface-lowest border border-outline rounded-xl text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        />
                        <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {resolveLogType(editingLog) === 'BRIDGING' && (
                <>
                  {/* Bridging Details */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Refueller Loading Details</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Source Tank</label>
                        <input 
                          type="text"
                          value={editForm.bridgingSourceTankId}
                          onChange={e => setEditForm({...editForm, bridgingSourceTankId: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          placeholder="Source Tank ID"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Refueller / Vehicle ID</label>
                        <input 
                          type="text"
                          value={editForm.bridgingVehicleId}
                          onChange={e => setEditForm({...editForm, bridgingVehicleId: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          placeholder="RF-XX"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Volumetrics */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Volumetrics</h4>
                    <div>
                      <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Total Volume (Liters)</label>
                      <input 
                        type="number"
                        value={editForm.volume}
                        onChange={e => setEditForm({...editForm, volume: e.target.valueAsNumber || 0})}
                        className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                      />
                    </div>
                  </div>

                  {/* QC Checks */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Quality Control & Density</h4>
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-4">
                        <label className="flex items-center space-x-3 bg-surface-lowest border border-outline rounded-xl p-3 cursor-pointer hover:border-primary transition-all">
                          <input 
                            type="checkbox"
                            checked={editForm.bridgingVisualCheck}
                            onChange={e => setEditForm({...editForm, bridgingVisualCheck: e.target.checked})}
                            className="w-4 h-4 rounded text-primary focus:ring-primary border-outline bg-surface-dim"
                          />
                          <span className="text-[12px] font-bold text-on-surface uppercase tracking-wider">QC Visual Check Pass</span>
                        </label>
                        <label className="flex items-center space-x-3 bg-surface-lowest border border-outline rounded-xl p-3 cursor-pointer hover:border-primary transition-all">
                          <input 
                            type="checkbox"
                            checked={editForm.bridgingCwdCheck}
                            onChange={e => setEditForm({...editForm, bridgingCwdCheck: e.target.checked})}
                            className="w-4 h-4 rounded text-primary focus:ring-primary border-outline bg-surface-dim"
                          />
                          <span className="text-[12px] font-bold text-on-surface uppercase tracking-wider">QC CWD Check Pass</span>
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Observed Density (kg/m³)</label>
                          <input 
                            type="number"
                            step="0.1"
                            value={editForm.bridgingDensity || ''}
                            onChange={e => setEditForm({...editForm, bridgingDensity: e.target.valueAsNumber || 0})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                            placeholder="0.0"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Observed Temp (°C)</label>
                          <input 
                            type="number"
                            step="0.1"
                            value={editForm.bridgingTemperature || ''}
                            onChange={e => setEditForm({...editForm, bridgingTemperature: e.target.valueAsNumber || 0})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none font-mono"
                            placeholder="0.0"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Timings */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Operation Timings</h4>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Operation Date</label>
                        <div className="relative">
                          <input 
                            type="date"
                            value={editForm.date}
                            onChange={e => setEditForm({...editForm, date: e.target.value})}
                            className="w-full pl-10 pr-4 py-2 bg-surface-lowest border border-outline rounded-xl text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                          />
                          <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Start Time</label>
                          <ManualTimeInput
                            value={editForm.timeStart}
                            onChange={val => setEditForm({...editForm, timeStart: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">End Time</label>
                          <ManualTimeInput
                            value={editForm.timeEnd}
                            onChange={val => setEditForm({...editForm, timeEnd: val})}
                            className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-mono font-bold focus:border-primary outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Personnel Involved */}
                  <div>
                    <h4 className="text-[10px] font-black text-primary uppercase tracking-[0.3em] mb-3">Personnel Involved</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Fueling Operator Name</label>
                        <select 
                          value={editForm.bridgingOperatorId}
                          onChange={e => setEditForm({...editForm, bridgingOperatorId: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        >
                          <option value="">SELECT OPERATOR...</option>
                          {(activeOperators.length > 0 ? activeOperators : staff).map(op => (
                            <option key={op.id} value={op.name}>{op.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-1.5">Verifying Officer Name</label>
                        <select 
                          value={editForm.bridgingSupervisor}
                          onChange={e => setEditForm({...editForm, bridgingSupervisor: e.target.value})}
                          className="w-full bg-surface-lowest border border-outline rounded-xl px-3 py-2 text-on-surface text-[12px] font-bold focus:border-primary outline-none"
                        >
                          <option value="">SELECT OFFICER...</option>
                          {(activeOfficers.length > 0 ? activeOfficers : staff).map(off => (
                            <option key={off.id} value={off.name}>{off.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Footer: sticky/fixed */}
            <div className="p-5 sm:p-8 pt-4 border-t border-outline shrink-0 flex gap-4">
              <button 
                type="button"
                onClick={() => editingLog && openPrintInvoice(editingLog, user)}
                className="px-4 bg-primary/10 border border-primary/30 text-primary hover-kinetic-gradient font-black uppercase tracking-[0.2em] py-4 rounded-xl transition-all active:scale-95 text-[11px] flex items-center justify-center gap-2 cursor-pointer"
                title="Print / View Delivery Invoice (FORM NO: G-001)"
              >
                <FileText className="w-4 h-4" />
                <span className="hidden sm:inline">Invoice</span>
              </button>
              <button 
                type="button"
                onClick={() => setShowConfirmDelete(true)}
                disabled={saving}
                className="flex-1 bg-error/10 border border-error/30 text-error hover-gradient-error font-black uppercase tracking-[0.2em] py-4 rounded-xl transition-all active:scale-95 text-[11px] disabled:opacity-30 disabled:cursor-not-allowed"
              >
                {saving ? 'Processing...' : 'Delete Record'}
              </button>
              <button 
                type="button"
                onClick={handleSaveEdit}
                disabled={saving || !isValidTicket}
                className="flex-[2] kinetic-gradient text-white font-black uppercase tracking-[0.2em] py-4 rounded-xl shadow-premium hover:shadow-glow transition-all active:scale-95 text-[11px] disabled:opacity-30 disabled:cursor-not-allowed"
              >
                {saving ? 'Saving...' : 'Save Log Record'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Nice Confirm Delete Modal */}
      {showConfirmDelete && editingLog && createPortal(
        <div 
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setShowConfirmDelete(false)}
        >
          <div 
            className="bg-surface-container rounded-[24px] sm:rounded-[32px] p-6 sm:p-8 max-w-sm w-full mx-4 shadow-premium border border-outline my-auto animate-in zoom-in-95 duration-200"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-4 mb-6">
              <div className="p-3 rounded-2xl bg-error/10 border border-error/20">
                <AlertTriangle className="w-6 h-6 text-error" />
              </div>
              <div>
                <p className="text-sm font-black text-on-surface uppercase tracking-tight">Confirm Deletion</p>
                <p className="text-[10px] font-black text-on-surface-dim opacity-60 uppercase tracking-widest mt-0.5">This cannot be undone</p>
              </div>
            </div>
            
            <p className="text-[12px] font-bold text-on-surface-dim leading-relaxed mb-8">
              Are you absolutely sure you want to delete this operational log record? This action is permanent.
            </p>
            
            <div className="flex gap-3">
              <button 
                type="button"
                onClick={() => setShowConfirmDelete(false)} 
                className="flex-1 px-4 py-3 rounded-xl border border-outline hover:bg-surface-container-low text-[11px] font-black uppercase tracking-widest text-on-surface-dim transition-all active:scale-95"
              >
                Cancel
              </button>
              <button 
                type="button"
                onClick={handleDeleteLog} 
                disabled={saving}
                className="flex-1 px-4 py-3 rounded-xl bg-error hover:bg-error/90 text-white text-[11px] font-black uppercase tracking-widest transition-all active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed"
              >
                {saving ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      <style>{`
        @media (max-width: 1023px) {
          html.modal-open .sticky.top-0,
          html.modal-open header,
          html.modal-open .fixed.bottom-6 {
            display: none !important;
          }
        }
      `}</style>
    </div>
  );
};
