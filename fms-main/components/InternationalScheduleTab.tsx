import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  Upload, Download, FileSpreadsheet, Plus, Trash2, CheckCircle2, 
  AlertTriangle, RefreshCw, Search, Calendar, Globe, Clock, Plane, 
  Eye, Check, X, ShieldAlert, Layers, Filter, ToggleLeft, ToggleRight, Pencil,
  Anchor, Lock
} from 'lucide-react';
import { InternationalSchedule, ScheduleCrossCheckResult, CrossCheckStatus, UserRole } from '../types';
import { useOperationalData } from '../context/OperationalDataContext';
import { scheduleImportService } from '../services/scheduleImportService';
import type { NotificationType } from '../context/NotificationContext';
import { serverTimeService } from '../services/serverTimeService';
import { ManualTimeInput } from './ManualTimeInput';
import {
  isRouteDomestic,
  extractIataAirlineCode,
  isDepartureFuelingLeg,
  classifyFlightScope,
  getScheduleValidityStatus,
  isScheduleExpired,
} from '../utils/airportClassification';
import { lookupHistoricalBacklogUplift, HISTORICAL_CHANNEL_DAILY_DEFAULTS } from '../services/historicalUpliftBaselines';
import {
  ForecastManualProjections,
  NonScheduledChannelKey,
  ProjectionPeriod,
  SingleDayProjectionEntry,
  SingleDayProjectionMode,
  ChannelProjectionSetting,
  loadCachedManualProjections,
  fetchRemoteManualProjections,
  saveManualProjectionsAndSync,
  subscribeManualProjections,
  getChannelRecurringDailyLiters,
  resolveChannelLitersForDate,
} from '../services/forecastProjectionService';

interface InternationalScheduleTabProps {
  push: (msg: string, type?: NotificationType) => void;
  confirm: (msg: string, cb: () => void) => void;
  currentUser?: any;
}

export const InternationalScheduleTab: React.FC<InternationalScheduleTabProps> = ({
  push,
  confirm,
  currentUser
}) => {
  const {
    internationalSchedules = [],
    importInternationalSchedules,
    saveInternationalSchedule,
    deleteInternationalSchedule,
    deleteAllInternationalSchedules,
    toggleInternationalScheduleActive,
    crossCheckDailyFlights,
    selectedBriefingDate
  } = useOperationalData();

  const [activeSubTab, setActiveSubTab] = useState<'master' | 'crosscheck' | 'projections'>('master');
  const [searchQuery, setSearchQuery] = useState('');
  const [airlineFilter, setAirlineFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'UPCOMING' | 'EXPIRED' | 'INACTIVE'>('ALL');
  const todayMvtStr = serverTimeService.getServerDate();
  const isAdmin = currentUser?.role === UserRole.ADMIN;

  // Non-Scheduled Projections State (Marine Loading, Ad-Hoc Movements, Seaplane + Single-Day Entries)
  const [manualProjections, setManualProjections] = useState<ForecastManualProjections>(() => loadCachedManualProjections());
  const [singleDayChannel, setSingleDayChannel] = useState<NonScheduledChannelKey>('marineLoading');
  const [singleDayDate, setSingleDayDate] = useState<string>(() => serverTimeService.getServerDate());
  const [singleDayLiters, setSingleDayLiters] = useState<string>('');
  const [singleDayMode, setSingleDayMode] = useState<SingleDayProjectionMode>('ADD');
  const [singleDayNotes, setSingleDayNotes] = useState<string>('');
  const [editingSingleDayId, setEditingSingleDayId] = useState<string | null>(null);
  const [showPastSingleDays, setShowPastSingleDays] = useState<boolean>(false);
  const singleDayFormRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void fetchRemoteManualProjections().then(remote => {
      if (active && remote) setManualProjections(remote);
    });
    const unsub = subscribeManualProjections(next => {
      if (active) setManualProjections(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const persistProjections = (next: ForecastManualProjections) => {
    setManualProjections(next);
    void saveManualProjectionsAndSync(next, currentUser?.name || 'System Admin');
  };

  const handleUpdateRecurringProjection = (
    channel: NonScheduledChannelKey,
    patch: Partial<ChannelProjectionSetting>
  ) => {
    if (!isAdmin) {
      push('Only System Administrators can edit fuel projections.', 'warning');
      return;
    }
    const next: ForecastManualProjections = {
      ...manualProjections,
      [channel]: { ...manualProjections[channel], ...patch },
    };
    persistProjections(next);
  };

  const handleSaveSingleDayProjection = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      push('Only System Administrators can add or edit single-day projections.', 'warning');
      return;
    }
    const litersNum = Math.round(Number(singleDayLiters) || 0);
    if (!singleDayDate || !/^\d{4}-\d{2}-\d{2}$/.test(singleDayDate)) {
      push('Please select a valid date for the single-day projection.', 'warning');
      return;
    }
    if (litersNum <= 0) {
      push('Please enter a projected volume greater than 0 L.', 'warning');
      return;
    }

    const entry: SingleDayProjectionEntry = {
      id: editingSingleDayId || `sdp-${singleDayDate}-${singleDayChannel}-${serverTimeService.getServerEpochMs()}`,
      date: singleDayDate,
      channel: singleDayChannel,
      liters: litersNum,
      mode: singleDayMode,
      notes: singleDayNotes.trim(),
      createdBy: currentUser?.name || 'System Admin',
      createdAt: serverTimeService.getServerIso(),
    };

    const existing = manualProjections.singleDayProjections || [];
    const updatedList = editingSingleDayId
      ? existing.map(item => (item.id === editingSingleDayId ? entry : item))
      : [...existing, entry];

    persistProjections({
      ...manualProjections,
      singleDayProjections: updatedList,
    });

    const channelLabel =
      singleDayChannel === 'marineLoading'
        ? 'Marine Loading'
        : singleDayChannel === 'adhocMovements'
        ? 'Ad-Hoc Movements'
        : 'Seaplane Operations';

    push(
      `${editingSingleDayId ? 'Updated' : 'Added'} single-day ${channelLabel} projection (${litersNum.toLocaleString()} L on ${singleDayDate}).`,
      'success'
    );
    setEditingSingleDayId(null);
    setSingleDayLiters('');
    setSingleDayNotes('');
  };

  const handleEditSingleDayProjection = (entry: SingleDayProjectionEntry) => {
    if (!isAdmin) return;
    setEditingSingleDayId(entry.id);
    setSingleDayChannel(entry.channel);
    setSingleDayDate(entry.date);
    setSingleDayLiters(String(entry.liters));
    setSingleDayMode(entry.mode);
    setSingleDayNotes(entry.notes || '');
    singleDayFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleDeleteSingleDayProjection = (entry: SingleDayProjectionEntry) => {
    if (!isAdmin) return;
    confirm(
      `Remove single-day projection of ${entry.liters.toLocaleString()} L on ${entry.date}?`,
      () => {
        const updatedList = (manualProjections.singleDayProjections || []).filter(e => e.id !== entry.id);
        persistProjections({
          ...manualProjections,
          singleDayProjections: updatedList,
        });
        if (editingSingleDayId === entry.id) {
          setEditingSingleDayId(null);
          setSingleDayLiters('');
          setSingleDayNotes('');
        }
        push('Single-day projection removed.', 'info');
      }
    );
  };

  const handleClearPastSingleDayProjections = () => {
    if (!isAdmin) return;
    const pastCount = (manualProjections.singleDayProjections || []).filter(e => e.date < todayMvtStr).length;
    if (pastCount === 0) return;
    confirm(`Clear ${pastCount} past single-day projection(s) before ${todayMvtStr}?`, () => {
      const remaining = (manualProjections.singleDayProjections || []).filter(e => e.date >= todayMvtStr);
      persistProjections({
        ...manualProjections,
        singleDayProjections: remaining,
      });
      push(`Cleared ${pastCount} expired single-day projection(s).`, 'info');
    });
  };

  const recurringDailyByChannel = useMemo(() => ({
    marineLoading: getChannelRecurringDailyLiters(manualProjections.marineLoading, HISTORICAL_CHANNEL_DAILY_DEFAULTS.MARINE_LOADING),
    adhocMovements: getChannelRecurringDailyLiters(manualProjections.adhocMovements, HISTORICAL_CHANNEL_DAILY_DEFAULTS.ADHOC),
    seaplane: getChannelRecurringDailyLiters(manualProjections.seaplane, HISTORICAL_CHANNEL_DAILY_DEFAULTS.SEAPLANE),
  }), [manualProjections]);

  const upcomingSingleDayCount = useMemo(
    () => (manualProjections.singleDayProjections || []).filter(e => e.date >= todayMvtStr).length,
    [manualProjections.singleDayProjections, todayMvtStr]
  );

  const pastSingleDayCount = useMemo(
    () => (manualProjections.singleDayProjections || []).filter(e => e.date < todayMvtStr).length,
    [manualProjections.singleDayProjections, todayMvtStr]
  );

  const visibleSingleDayProjections = useMemo(() => {
    const all = manualProjections.singleDayProjections || [];
    return showPastSingleDays ? all : all.filter(e => e.date >= todayMvtStr);
  }, [manualProjections.singleDayProjections, showPastSingleDays, todayMvtStr]);

  const fmtCompactL = (liters: number) => {
    const abs = Math.abs(liters);
    if (abs >= 1_000_000) return `${(liters / 1_000_000).toFixed(2)}M`;
    if (abs >= 1_000) return `${(liters / 1_000).toFixed(1)}k`;
    return `${Math.round(liters)}`;
  };

  // File Upload State
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [parsedSchedules, setParsedSchedules] = useState<InternationalSchedule[]>([]);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [uploadFilename, setUploadFilename] = useState('');

  // Add/Edit Manual Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<InternationalSchedule | null>(null);

  // Form inputs
  const [flightNumber, setFlightNumber] = useState('');
  const [airlineCode, setAirlineCode] = useState('');
  const [airlineName, setAirlineName] = useState('');
  const [origin, setOrigin] = useState('DXB');
  const [destination, setDestination] = useState('MLE');
  const [sta, setSta] = useState('08:00');
  const [std, setStd] = useState('09:30');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
  const [aircraftType, setAircraftType] = useState('B777-300ER');
  const [estimatedUpliftLiters, setEstimatedUpliftLiters] = useState(45000);
  const [effectiveFrom, setEffectiveFrom] = useState(() => serverTimeService.getServerDate());
  const [effectiveTo, setEffectiveTo] = useState(() => serverTimeService.getRelativeDate(90));

  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'INT' | 'DOM'>('ALL');
  const [crossCheckCategoryFilter, setCrossCheckCategoryFilter] = useState<'ALL' | 'INT' | 'DOM'>('ALL');
  const [activeSubTabTooltip, setActiveSubTabTooltip] = useState<string | null>(null);

  const triggerSubTabTooltip = (tab: string) => {
    setActiveSubTabTooltip(tab);
    setTimeout(() => setActiveSubTabTooltip(null), 2000);
  };

  const uniqueAirlines = Array.from(
    new Set(internationalSchedules.map(s => scheduleImportService.normalizeAirlineName(s.airlineName)))
  ).sort();

  const resolveScheduleDomestic = (sch: InternationalSchedule): boolean =>
    isRouteDomestic({
      origin: sch.origin,
      destination: sch.destination,
      isDomestic: sch.isDomestic,
      flightNumber: sch.flightNumber,
      airlineName: sch.airlineName,
    });

  const filteredSchedules = internationalSchedules.filter(s => {
    const q = searchQuery.toLowerCase();
    const normalizedAirline = scheduleImportService.normalizeAirlineName(s.airlineName);
    const matchesSearch = 
      s.flightNumber.toLowerCase().includes(q) ||
      s.airlineName.toLowerCase().includes(q) ||
      normalizedAirline.toLowerCase().includes(q) ||
      s.aircraftType.toLowerCase().includes(q) ||
      s.origin.toLowerCase().includes(q) ||
      s.destination.toLowerCase().includes(q);

    // Always refer to destination/route airports to determine INT vs DOM
    const isDomestic = resolveScheduleDomestic(s);

    const matchesCategory = categoryFilter === 'ALL' ||
      (categoryFilter === 'DOM' && isDomestic) ||
      (categoryFilter === 'INT' && !isDomestic);

    const matchesAirline = airlineFilter === 'ALL' || normalizedAirline === airlineFilter;
    const validity = getScheduleValidityStatus(s, todayMvtStr);
    const matchesStatus = statusFilter === 'ALL' ||
      (statusFilter === 'ACTIVE' && validity === 'ACTIVE') ||
      (statusFilter === 'UPCOMING' && validity === 'UPCOMING') ||
      (statusFilter === 'EXPIRED' && validity === 'EXPIRED') ||
      (statusFilter === 'INACTIVE' && (validity === 'INACTIVE' || validity === 'EXPIRED'));

    return matchesSearch && matchesCategory && matchesAirline && matchesStatus;
  });

  const renderRouteBadge = (sch: InternationalSchedule) => {
    const orig = (sch.origin || 'INT').toUpperCase();
    const dest = (sch.destination || 'MLE').toUpperCase();
    const hasSta = Boolean(sch.sta && sch.sta.trim() && sch.sta !== '-' && sch.sta !== '--:--');
    const hasStd = Boolean(sch.std && sch.std.trim() && sch.std !== '-' && sch.std !== '--:--');

    // Arrival-only leg (no STD): display accurate one-way route instead of false round-trip
    if (orig !== 'MLE' && dest === 'MLE' && hasSta && !hasStd) {
      return (
        <span className="px-2.5 py-1 rounded-xl bg-surface-container-low border border-outline/40 text-[10px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shadow-sm">
          <span className="text-on-surface">{orig}</span>
          <span className="text-[8.5px] font-semibold text-on-surface-dim opacity-40">➔</span>
          <span className="text-on-surface-dim">MLE</span>
          <span className="text-[8px] font-black px-1 py-0.5 rounded bg-surface-dim text-on-surface-dim uppercase">ARR</span>
        </span>
      );
    }
    if (orig !== 'MLE' && dest === 'MLE') {
      return (
        <span className="px-2.5 py-1 rounded-xl bg-surface-container-low border border-outline/40 text-[10px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shadow-sm">
          <span className="text-on-surface">{orig}</span>
          <span className="text-[8.5px] font-semibold text-on-surface-dim opacity-40">➔ MLE ➔</span>
          <span className="text-on-surface">{orig}</span>
        </span>
      );
    }
    if (orig === 'MLE' && dest !== 'MLE') {
      return (
        <span className="px-2.5 py-1 rounded-xl bg-surface-container-low border border-outline/40 text-[10px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shadow-sm">
          <span className="text-[8.5px] font-semibold text-on-surface-dim opacity-40">MLE ➔</span>
          <span className="text-on-surface">{dest}</span>
        </span>
      );
    }
    if (orig !== 'MLE' && dest !== 'MLE') {
      return (
        <span className="px-2.5 py-1 rounded-xl bg-surface-container-low border border-outline/40 text-[10px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shadow-sm">
          <span className="text-on-surface">{orig}</span>
          <span className="text-[8.5px] font-semibold text-on-surface-dim opacity-40">➔ MLE ➔</span>
          <span className="text-on-surface">{dest}</span>
        </span>
      );
    }
    return (
      <span className="px-2.5 py-1 rounded-xl bg-surface-container-low border border-outline/40 text-[10px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shadow-sm">
        <span className="text-on-surface">{orig}</span>
        <span className="text-[8.5px] font-semibold text-on-surface-dim opacity-40">➔</span>
        <span className="text-on-surface">{dest}</span>
      </span>
    );
  };

  // Handle File Upload Select (.xlsx, .xls)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadFilename(file.name);
    const uploader = currentUser?.name || 'System Admin';
    const isExcel = file.name.endsWith('.xlsx') || file.name.endsWith('.xls');

    if (!isExcel) {
      push('Please select a valid MACL Excel schedule workbook (.xlsx or .xls)', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      const buffer = event.target?.result as ArrayBuffer;
      if (buffer) {
        try {
          const { schedules, errors, stats } = await scheduleImportService.parseScheduleExcel(buffer, file.name, uploader);
          setParsedSchedules(schedules);
          const domCount = schedules.filter(s => s.isDomestic).length;
          const intlCount = schedules.length - domCount;
          const seasonTag = stats.season && stats.season !== 'UNKNOWN' ? ` [${stats.season}]` : '';
          setParseErrors(errors.length > 0 ? errors : [
            `Parsed MACL Schedule${seasonTag}: ${schedules.length} flights (${intlCount} International, ${domCount} Domestic) across ${stats.airlineCount} airlines from Days of OPS & Domestic tabs.`
          ]);
          setPreviewModalOpen(true);
        } catch (err: any) {
          push('Failed to parse Excel file: ' + err.message, 'error');
        }
      }
    };
    reader.readAsArrayBuffer(file);

    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleConfirmImport = async () => {
    if (parsedSchedules.length === 0) return;
    try {
      await importInternationalSchedules(parsedSchedules);
      push(`Successfully imported ${parsedSchedules.length} international schedules!`, 'success');
      setPreviewModalOpen(false);
      setParsedSchedules([]);
      setParseErrors([]);
    } catch (err: any) {
      push('Failed to import schedules: ' + err.message, 'error');
    }
  };

  const handleClearAllSchedules = () => {
    confirm(
      'Are you sure you want to delete ALL flight schedules? This will wipe the current schedule registry so you can upload a clean new seasonal schedule.',
      async () => {
        try {
          await deleteAllInternationalSchedules();
          push('All flight schedules cleared successfully.', 'info');
        } catch (err: any) {
          push('Failed to clear schedules: ' + err.message, 'error');
        }
      }
    );
  };

  const handleOpenAddModal = () => {
    setEditingSchedule(null);
    setFlightNumber('');
    setAirlineCode('');
    setAirlineName('');
    setOrigin('DXB');
    setDestination('MLE');
    setSta('08:00');
    setStd('09:30');
    setDaysOfWeek([1, 2, 3, 4, 5, 6, 7]);
    setAircraftType('B777-300ER');
    setEstimatedUpliftLiters(45000);
    setEffectiveFrom(serverTimeService.getServerDate());
    setEffectiveTo(serverTimeService.getRelativeDate(90));
    setModalOpen(true);
  };

  const handleOpenEditModal = (sch: InternationalSchedule) => {
    setEditingSchedule(sch);
    setFlightNumber(sch.flightNumber);
    setAirlineCode(sch.airlineCode || '');
    setAirlineName(sch.airlineName);
    setOrigin(sch.origin);
    setDestination(sch.destination);
    setSta(sch.sta);
    setStd(sch.std);
    setDaysOfWeek(sch.daysOfWeek || [1, 2, 3, 4, 5, 6, 7]);
    setAircraftType(sch.aircraftType);
    setEstimatedUpliftLiters(sch.estimatedUpliftLiters);
    setEffectiveFrom(sch.effectiveFrom);
    setEffectiveTo(sch.effectiveTo);
    setModalOpen(true);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flightNumber.trim()) return push('Flight number is required', 'warning');
    if (!airlineName.trim()) return push('Airline name is required', 'warning');

    const cleanOrigin = origin.trim().toUpperCase();
    const cleanDest = destination.trim().toUpperCase();
    const cleanFlt = flightNumber.trim().toUpperCase();
    const resolvedDomestic = isRouteDomestic({
      origin: cleanOrigin,
      destination: cleanDest,
      flightNumber: cleanFlt,
      airlineName,
    });

    const item: InternationalSchedule = {
      id: editingSchedule ? editingSchedule.id : `intl-sch-${serverTimeService.getServerEpochMs()}`,
      flightNumber: cleanFlt,
      airlineCode: airlineCode.trim().toUpperCase() || extractIataAirlineCode(cleanFlt),
      airlineName,
      origin: cleanOrigin,
      destination: cleanDest,
      sta,
      std,
      daysOfWeek,
      aircraftType,
      estimatedUpliftLiters: Number(estimatedUpliftLiters) || (resolvedDomestic ? 2000 : 18000),
      effectiveFrom,
      effectiveTo,
      isActive: editingSchedule ? editingSchedule.isActive : true,
      isDomestic: resolvedDomestic,
      season: editingSchedule?.season,
      uploadedAt: editingSchedule ? editingSchedule.uploadedAt : serverTimeService.getServerIso(),
      uploadedBy: currentUser?.name || 'System Admin',
      sourceFilename: editingSchedule ? editingSchedule.sourceFilename : 'Manual Entry'
    };

    try {
      await saveInternationalSchedule(item);
      push(`Schedule ${cleanFlt} (${resolvedDomestic ? 'DOMESTIC' : 'INTL'} by destination) ${editingSchedule ? 'updated' : 'created'} successfully`, 'success');
      setModalOpen(false);
    } catch (err: any) {
      push('Failed to save schedule: ' + err.message, 'error');
    }
  };

  const handleReclassifyAllByDestination = () => {
    if (internationalSchedules.length === 0) return;
    confirm(
      `Recalibrate all ${internationalSchedules.length} schedules: verify INT/DOM by destination, calibrate per-flight uplifts from MACL historical backlog data, and auto-deactivate schedules expired before ${todayMvtStr}?`,
      async () => {
        try {
          const reclassified = internationalSchedules.map(sch => {
            const resolvedDom = resolveScheduleDomestic(sch);
            const normalizedAc = scheduleImportService.normalizeAircraftType(sch.aircraftType);
            const code = (sch.airlineCode && sch.airlineCode.trim().length >= 2)
              ? sch.airlineCode.trim().toUpperCase()
              : extractIataAirlineCode(sch.flightNumber);
            const routeCombined = `${sch.origin || ''}-${sch.destination || ''}`;
            const histMatch = lookupHistoricalBacklogUplift(sch.flightNumber, normalizedAc, code);
            const updatedUplift = histMatch && histMatch.liters > 0
              ? histMatch.liters
              : scheduleImportService.estimateUpliftByRouteAndAircraft(0, normalizedAc, routeCombined, resolvedDom);
            const expired = isScheduleExpired(sch, todayMvtStr);
            return {
              ...sch,
              airlineCode: code,
              isDomestic: resolvedDom,
              isActive: expired ? false : sch.isActive,
              estimatedUpliftLiters: updatedUplift,
            };
          });
          await importInternationalSchedules(reclassified);
          const intCount = reclassified.filter(s => !s.isDomestic).length;
          const domCount = reclassified.length - intCount;
          const expCount = reclassified.filter(s => isScheduleExpired(s, todayMvtStr)).length;
          push(`Calibrated ${reclassified.length} schedules (${intCount} INTL, ${domCount} DOMESTIC, ${expCount} expired auto-deactivated).`, 'success');
        } catch (err: any) {
          push('Failed to calibrate schedules: ' + err.message, 'error');
        }
      }
    );
  };

  const handleDeleteSchedule = (id: string, flightNo: string) => {
    confirm(`Are you sure you want to delete flight schedule ${flightNo}?`, async () => {
      try {
        await deleteInternationalSchedule(id);
        push(`Flight schedule ${flightNo} deleted`, 'info');
      } catch (err: any) {
        push('Failed to delete schedule: ' + err.message, 'error');
      }
    });
  };

  const toggleDayOfWeek = (day: number) => {
    setDaysOfWeek(prev => 
      prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day].sort()
    );
  };

  // Cross check results
  const crossCheckResults = crossCheckDailyFlights(selectedBriefingDate);

  const isItemDomestic = (r: ScheduleCrossCheckResult) => {
    return isRouteDomestic({
      origin: r.origin,
      destination: r.destination,
      route: r.route,
      isDomestic: r.isDomestic,
      flightNumber: r.flightNumber,
      airlineName: r.airlineName,
    });
  };

  const filteredCrossCheckResults = crossCheckResults.filter(r => {
    const isDom = isItemDomestic(r);
    if (crossCheckCategoryFilter === 'INT') return !isDom;
    if (crossCheckCategoryFilter === 'DOM') return isDom;
    return true;
  });

  const getStatusBadge = (status: CrossCheckStatus) => {
    switch (status) {
      case 'MATCHED':
        return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-success/10 text-success border border-success/20"><CheckCircle2 className="w-3.5 h-3.5" /> Schedule Confirmed</span>;
      case 'RETIMED':
        return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-500 border border-amber-500/20"><Clock className="w-3.5 h-3.5" /> Retimed Flight</span>;
      case 'AIRCRAFT_SWAP':
        return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-primary/10 text-primary border border-primary/20"><RefreshCw className="w-3.5 h-3.5" /> Aircraft Swap</span>;
      case 'UNSCHEDULED_ADDITION':
        return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-purple-500/10 text-purple-400 border border-purple-500/20"><Plus className="w-3.5 h-3.5" /> Ad-hoc / Unscheduled</span>;
      case 'CANCELLED_OR_MISSING':
        return <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-error/10 text-error border border-error/20"><AlertTriangle className="w-3.5 h-3.5" /> Expected / Not in FIDS</span>;
    }
  };

  const matchedCount = filteredCrossCheckResults.filter(r => r.status === 'MATCHED').length;
  const retimedCount = filteredCrossCheckResults.filter(r => r.status === 'RETIMED').length;
  const swapCount = filteredCrossCheckResults.filter(r => r.status === 'AIRCRAFT_SWAP').length;
  const missingCount = filteredCrossCheckResults.filter(r => r.status === 'CANCELLED_OR_MISSING').length;
  const adhocCount = filteredCrossCheckResults.filter(r => r.status === 'UNSCHEDULED_ADDITION').length;
  const totalChecked = filteredCrossCheckResults.length;
  const compliancePct = totalChecked > 0 ? Math.round((matchedCount / totalChecked) * 100) : 100;

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="bg-surface-container-low border border-outline rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-primary/10 border border-primary/20">
                <Globe className="w-6 h-6 text-primary" />
              </div>
              <div>
                <h2 className="text-lg font-black text-on-surface uppercase tracking-wider">
                  Flight Schedules
                </h2>
                <p className="text-xs text-on-surface-dim opacity-70 mt-0.5">
                  Import seasonal master schedules, cross-check live daily flights, and generate predictive fuel uplift forecasts.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-4 sm:flex sm:flex-nowrap items-center gap-1.5 sm:gap-2 w-full md:w-auto shrink-0">
            <input 
              type="file" 
              ref={fileInputRef}
              onChange={handleFileUpload}
              accept=".xlsx,.xls,.csv,.txt"
              className="hidden" 
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              title="Import Schedule"
              className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-2.5 rounded-xl sm:rounded-2xl kinetic-gradient text-white text-[10px] sm:text-[11px] font-black uppercase tracking-wider transition-all shadow-premium active:scale-95 border-none shrink-0 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Import Schedule</span>
              <span className="xl:hidden">Import</span>
            </button>

            <button
              onClick={handleOpenAddModal}
              title="Add Schedule"
              className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-2.5 rounded-xl sm:rounded-2xl bg-surface-container-low hover:bg-surface-container text-on-surface text-[10px] sm:text-[11px] font-black uppercase tracking-wider border border-outline transition-all active:scale-95 shrink-0 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-success shrink-0" />
              <span className="hidden xl:inline">Add Schedule</span>
              <span className="xl:hidden">Add</span>
            </button>

            {internationalSchedules.length > 0 && (
              <button
                onClick={handleReclassifyAllByDestination}
                className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-2.5 rounded-xl sm:rounded-2xl bg-primary/10 hover:bg-primary/20 text-primary text-[10px] sm:text-[11px] font-black uppercase tracking-wider border border-primary/25 transition-all active:scale-95 shrink-0 whitespace-nowrap cursor-pointer"
                title="Calibrate uplifts from historical backlog, verify INT/DOM by destination, and auto-deactivate expired schedules"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">Calibrate &amp; Sync</span>
                <span className="xl:hidden">Sync</span>
              </button>
            )}

            <button
              onClick={handleClearAllSchedules}
              className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-2.5 rounded-xl sm:rounded-2xl bg-error/10 hover:bg-error/20 text-error text-[10px] sm:text-[11px] font-black uppercase tracking-wider border border-error/30 transition-all active:scale-95 shrink-0 whitespace-nowrap cursor-pointer"
              title="Delete all schedules to upload a clean new schedule"
            >
              <Trash2 className="w-3.5 h-3.5 text-error shrink-0" />
              <span className="hidden xl:inline">Clear All</span>
              <span className="xl:hidden">Clear</span>
            </button>
          </div>
        </div>

        {/* Sub Navigation Bar with Animated Kinetic Gradient Sliding Squircle */}
        <div className="mt-6 pt-6 border-t border-outline">
          <div className="bg-surface-dim p-1.5 rounded-2xl border border-outline shadow-inner relative grid grid-cols-3 w-full xl:w-[860px] overflow-hidden">
            <div
              className={`absolute top-1.5 bottom-1.5 left-1.5 w-[calc(33.333%-4px)] rounded-xl kinetic-gradient-no-glow transition-transform duration-300 ease-out shadow-premium pointer-events-none will-change-transform ${
                activeSubTab === 'master'
                  ? 'translate-x-0'
                  : activeSubTab === 'crosscheck'
                  ? 'translate-x-full'
                  : 'translate-x-[200%]'
              }`}
            />
            <button
              type="button"
              onClick={() => {
                setActiveSubTab('master');
                triggerSubTabTooltip('master');
              }}
              className={`py-2.5 px-2.5 sm:px-4 rounded-xl text-xs font-black uppercase tracking-wider relative z-10 flex items-center justify-center gap-1.5 sm:gap-2 transition-colors duration-200 select-none ${
                activeSubTab === 'master' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              {activeSubTabTooltip === 'master' && (
                <div className="absolute bottom-full mb-3 bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[10px] font-black text-on-surface uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-150 sm:hidden">
                  Schedule Registry ({internationalSchedules.length})
                  <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container" />
                </div>
              )}
              <Layers className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline whitespace-nowrap">Schedule Registry ({internationalSchedules.length})</span>
              <span className="sm:hidden text-[10px] font-extrabold opacity-90">({internationalSchedules.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveSubTab('crosscheck');
                triggerSubTabTooltip('crosscheck');
              }}
              className={`py-2.5 px-2.5 sm:px-4 rounded-xl text-xs font-black uppercase tracking-wider relative z-10 flex items-center justify-center gap-1.5 sm:gap-2 transition-colors duration-200 select-none ${
                activeSubTab === 'crosscheck' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              {activeSubTabTooltip === 'crosscheck' && (
                <div className="absolute bottom-full mb-3 bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[10px] font-black text-on-surface uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-150 sm:hidden">
                  Daily Flight Cross-Check
                  <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container" />
                </div>
              )}
              <Clock className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline whitespace-nowrap">Daily Cross-Check</span>
              {retimedCount + swapCount + missingCount > 0 && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 transition-colors ${
                  activeSubTab === 'crosscheck'
                    ? 'bg-amber-400 text-on-warning-container shadow-sm'
                    : 'bg-warning text-on-warning'
                }`}>
                  {retimedCount + swapCount + missingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveSubTab('projections');
                triggerSubTabTooltip('projections');
              }}
              className={`py-2.5 px-2.5 sm:px-4 rounded-xl text-xs font-black uppercase tracking-wider relative z-10 flex items-center justify-center gap-1.5 sm:gap-2 transition-colors duration-200 select-none ${
                activeSubTab === 'projections' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              {activeSubTabTooltip === 'projections' && (
                <div className="absolute bottom-full mb-3 bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[10px] font-black text-on-surface uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-150 sm:hidden">
                  Marine, Ad-Hoc &amp; Seaplane Projections
                  <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container" />
                </div>
              )}
              <Anchor className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline whitespace-nowrap">Marine / Ad-Hoc / Sea</span>
              {upcomingSingleDayCount > 0 && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 transition-colors ${
                  activeSubTab === 'projections'
                    ? 'bg-white/20 text-white'
                    : 'bg-primary/15 text-primary'
                }`}>
                  {upcomingSingleDayCount}d
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* SUB-TAB 1: MASTER SCHEDULE REGISTRY */}
      {activeSubTab === 'master' && (
        <div className="space-y-4">
          {/* Controls & Filters */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-surface-container-low border border-outline p-4 rounded-2xl">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-dim" />
              <input
                type="text"
                placeholder="Search flight #, airline, aircraft..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 rounded-xl bg-surface-container-low border border-outline text-xs text-on-surface focus:outline-none focus:border-primary transition-all"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto">
              <select
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value as any)}
                className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-xs text-on-surface focus:outline-none focus:border-primary font-semibold"
              >
                <option value="ALL">All Categories</option>
                <option value="INT">International Only</option>
                <option value="DOM">Domestic Only</option>
              </select>

              <select
                value={airlineFilter}
                onChange={e => setAirlineFilter(e.target.value)}
                className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="ALL">All Airlines ({uniqueAirlines.length})</option>
                {uniqueAirlines.map(a => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as any)}
                className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="ALL">All Status</option>
                <option value="ACTIVE">Active Today</option>
                <option value="UPCOMING">Upcoming</option>
                <option value="EXPIRED">Expired (Auto-Inactive)</option>
                <option value="INACTIVE">All Inactive / Expired</option>
              </select>
            </div>
          </div>

          {/* Schedules Data Table */}
          <div className="overflow-x-auto rounded-2xl border border-outline">
            <table className="min-w-[850px] w-full divide-y divide-outline text-left">
              <thead className="bg-surface-container-low">
                <tr>
                  <th className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Flight #</th>
                  <th className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Airline</th>
                  <th className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Route</th>
                  <th className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">STA / STD</th>
                  <th className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Days of Week</th>
                  <th className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Aircraft</th>
                  <th className="px-6 py-4 text-right text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Est. Uplift (Flt / Wk)</th>
                  <th className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Validity Period</th>
                  <th className="px-6 py-4 text-center text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Status</th>
                  <th className="px-6 py-4 text-right text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">Actions</th>
                </tr>
              </thead>
              <tbody className="bg-surface-container-lowest divide-y divide-outline">
                {filteredSchedules.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-on-surface-dim opacity-70">
                      No international schedules found matching criteria.
                    </td>
                  </tr>
                ) : (
                  filteredSchedules.map(sch => (
                    <tr key={sch.id} className="hover:bg-primary/[0.02] transition-colors group">
                      <td className="px-6 py-5 whitespace-nowrap text-sm font-black tracking-wider text-primary">
                        {sch.flightNumber}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-on-surface">{scheduleImportService.normalizeAirlineName(sch.airlineName)}</span>
                          <span className="opacity-50 text-[10px]">({sch.airlineCode && sch.airlineCode.length >= 2 ? sch.airlineCode : extractIataAirlineCode(sch.flightNumber)})</span>
                          {resolveScheduleDomestic(sch) ? (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-secondary/15 text-secondary border border-secondary/30">
                              DOMESTIC
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-primary/15 text-primary border border-primary/30">
                              INTL
                            </span>
                          )}
                          {sch.season && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-amber-500/15 text-amber-400 border border-amber-500/30">
                              {sch.season}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap font-medium">
                        {renderRouteBadge(sch)}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap font-mono font-semibold text-on-surface">
                        {sch.sta} / {sch.std}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap">
                        <div className="flex gap-1">
                          {[1, 2, 3, 4, 5, 6, 7].map(day => {
                            const active = sch.daysOfWeek.includes(day);
                            const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
                            return (
                              <span 
                                key={day}
                                className={`w-5 h-5 rounded-md text-[9px] font-black flex items-center justify-center border ${
                                  active 
                                    ? 'bg-primary/20 text-primary border-primary/30' 
                                    : 'bg-surface-container-low text-on-surface-dim opacity-30 border-transparent'
                                }`}
                              >
                                {labels[day - 1]}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap text-sm font-bold text-on-surface-dim">
                        {sch.aircraftType}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap font-mono text-right">
                        {isDepartureFuelingLeg(sch) ? (() => {
                          const code = sch.airlineCode && sch.airlineCode.length >= 2 ? sch.airlineCode : extractIataAirlineCode(sch.flightNumber);
                          const histMatch = lookupHistoricalBacklogUplift(sch.flightNumber, sch.aircraftType, code);
                          const perFlt = sch.estimatedUpliftLiters || histMatch?.liters || 0;
                          const freq = Array.isArray(sch.daysOfWeek) && sch.daysOfWeek.length > 0 ? sch.daysOfWeek.length : 1;
                          const weeklyTotal = perFlt * freq;
                          return (
                            <div className="flex flex-col items-end">
                              <div className="flex items-center gap-1.5">
                                {histMatch && (
                                  <span className="text-[8px] font-sans font-black px-1 py-0.5 rounded bg-primary/10 text-primary uppercase" title="Calibrated from MACL historical refueling backlog">
                                    HIST
                                  </span>
                                )}
                                <span className="font-bold text-success">{perFlt.toLocaleString()} L/flt</span>
                              </div>
                              <span className="text-[10px] text-on-surface-dim font-semibold">
                                {weeklyTotal.toLocaleString()} L/wk ({freq}×/wk)
                              </span>
                            </div>
                          );
                        })() : (
                          <span className="text-on-surface-dim opacity-55 text-[11px] font-semibold" title="Arrival-only leg into MLE — refueled at origin airport (not double-counted in Forecast)">
                            Arrival Leg
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap text-xs text-on-surface-dim font-mono">
                        {sch.effectiveFrom} ➔ {sch.effectiveTo}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap text-center">
                        {(() => {
                          const validity = getScheduleValidityStatus(sch, todayMvtStr);
                          if (validity === 'EXPIRED') {
                            return (
                              <span
                                className="inline-block px-3 py-1 text-[9px] font-black rounded-xl border uppercase tracking-widest bg-error/10 text-error/80 border-error/25"
                                title={`Automatically inactive: validity ended on ${sch.effectiveTo} (today is ${todayMvtStr})`}
                              >
                                EXPIRED
                              </span>
                            );
                          }
                          if (validity === 'UPCOMING') {
                            return (
                              <button
                                onClick={() => toggleInternationalScheduleActive(sch.id, !sch.isActive)}
                                className="px-3 py-1 text-[9px] font-black rounded-xl border uppercase tracking-widest transition-all bg-amber-500/10 text-amber-500 border-amber-500/30 hover:bg-amber-500/20"
                                title={`Starts on ${sch.effectiveFrom} — click to disable before start`}
                              >
                                UPCOMING
                              </button>
                            );
                          }
                          return (
                            <button
                              onClick={() => toggleInternationalScheduleActive(sch.id, !sch.isActive)}
                              className={`px-3 py-1 text-[9px] font-black rounded-xl border uppercase tracking-widest transition-all ${
                                sch.isActive 
                                  ? 'bg-success/10 text-success border-success/20 hover:bg-success/20' 
                                  : 'bg-on-surface-dim/10 text-on-surface-dim border-on-surface-dim/20 hover:bg-on-surface-dim/20'
                              }`}
                              title={sch.isActive ? 'Active - Click to Deactivate' : 'Inactive - Click to Activate'}
                            >
                              {sch.isActive ? 'ACTIVE' : 'INACTIVE'}
                            </button>
                          );
                        })()}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleOpenEditModal(sch)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-primary/10 text-primary text-[9px] font-black uppercase tracking-widest transition-all"
                            title="Edit Schedule"
                          >
                            <Pencil className="w-3.5 h-3.5" /> EDIT
                          </button>
                          <button
                            onClick={() => handleDeleteSchedule(sch.id, sch.flightNumber)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-error/10 text-error text-[9px] font-black uppercase tracking-widest transition-all"
                            title="Delete Schedule"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> REMOVE
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: DAILY FLIGHT CROSS-CHECK */}
      {activeSubTab === 'crosscheck' && (
        <div className="space-y-6">
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
            <div className="bg-surface-container-low border border-outline rounded-3xl p-5 shadow-sm">
              <div className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-70">
                Compliance Rate
              </div>
              <div className="text-2xl font-black text-primary mt-2">
                {compliancePct}%
              </div>
              <div className="text-[11px] text-on-surface-dim mt-1">
                {matchedCount} of {totalChecked} Confirmed
              </div>
            </div>

            <div className="bg-surface-container-low border border-outline rounded-3xl p-5 shadow-sm">
              <div className="text-[10px] font-black uppercase tracking-widest text-amber-500 opacity-80">
                Retimed Flights
              </div>
              <div className="text-2xl font-black text-amber-500 mt-2">
                {retimedCount}
              </div>
              <div className="text-[11px] text-on-surface-dim mt-1">
                STA/STD &gt; 15 min shift
              </div>
            </div>

            <div className="bg-surface-container-low border border-outline rounded-3xl p-5 shadow-sm">
              <div className="text-[10px] font-black uppercase tracking-widest text-primary opacity-80">
                Aircraft Swaps
              </div>
              <div className="text-2xl font-black text-primary mt-2">
                {swapCount}
              </div>
              <div className="text-[11px] text-on-surface-dim mt-1">
                Equipment change
              </div>
            </div>

            <div className="bg-surface-container-low border border-outline rounded-3xl p-5 shadow-sm">
              <div className="text-[10px] font-black uppercase tracking-widest text-error opacity-80">
                Expected / Missing
              </div>
              <div className="text-2xl font-black text-error mt-2">
                {missingCount}
              </div>
              <div className="text-[11px] text-on-surface-dim mt-1">
                Not in FIDS today
              </div>
            </div>

            <div className="bg-surface-container-low border border-outline rounded-3xl p-5 shadow-sm col-span-2 sm:col-span-1">
              <div className="text-[10px] font-black uppercase tracking-widest text-purple-400 opacity-80">
                Ad-hoc / Unscheduled
              </div>
              <div className="text-2xl font-black text-purple-400 mt-2">
                {adhocCount}
              </div>
              <div className="text-[11px] text-on-surface-dim mt-1">
                Operating today
              </div>
            </div>
          </div>

          {/* Cross Check Details List */}
          <div className="bg-surface-container-low border border-outline rounded-3xl p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-outline/40 pb-4">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-on-surface">
                  Daily Flight Cross-Check Analysis for {selectedBriefingDate}
                </h3>
                <p className="text-xs text-on-surface-dim opacity-70 mt-0.5">
                  Cross-referencing active daily operational flights with imported seasonal master schedule baselines.
                </p>
              </div>

              {/* Category Filter Pills (ALL / INT / DOM) with Animated Kinetic Gradient Sliding Pill */}
              <div className="bg-surface-dim p-1 rounded-2xl border border-outline relative flex items-center self-start sm:self-auto shadow-inner min-w-[280px] overflow-hidden">
                <div
                  className={`absolute top-1 bottom-1 rounded-xl kinetic-gradient-no-glow transition-all duration-300 ease-out shadow-premium pointer-events-none will-change-transform ${
                    crossCheckCategoryFilter === 'ALL'
                      ? 'w-[calc(33.333%-2px)] left-1'
                      : crossCheckCategoryFilter === 'INT'
                      ? 'w-[calc(33.333%-2px)] left-[calc(33.333%+1px)]'
                      : 'w-[calc(33.333%-2px)] left-[calc(66.666%+1px)]'
                  }`}
                />
                <button
                  onClick={() => setCrossCheckCategoryFilter('ALL')}
                  className={`flex-1 text-center px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all relative z-10 whitespace-nowrap ${
                    crossCheckCategoryFilter === 'ALL'
                      ? 'text-white'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  ALL ({crossCheckResults.length})
                </button>
                <button
                  onClick={() => setCrossCheckCategoryFilter('INT')}
                  className={`flex-1 text-center px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all relative z-10 whitespace-nowrap ${
                    crossCheckCategoryFilter === 'INT'
                      ? 'text-white'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  INT ({crossCheckResults.filter(r => !isItemDomestic(r)).length})
                </button>
                <button
                  onClick={() => setCrossCheckCategoryFilter('DOM')}
                  className={`flex-1 text-center px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all relative z-10 whitespace-nowrap ${
                    crossCheckCategoryFilter === 'DOM'
                      ? 'text-white'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  DOM ({crossCheckResults.filter(r => isItemDomestic(r)).length})
                </button>
              </div>
            </div>

            <div className="divide-y divide-outline/30">
              {filteredCrossCheckResults.length === 0 ? (
                <div className="py-12 text-center text-on-surface-dim opacity-80">
                  {internationalSchedules.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2">
                      <AlertTriangle className="w-8 h-8 text-amber-400 opacity-60 mb-1" />
                      <p className="font-black text-sm text-on-surface uppercase tracking-wider">No Master Schedules Loaded</p>
                      <p className="text-xs text-on-surface-dim opacity-70 max-w-md">Import a seasonal flight schedule workbook (.xlsx) to run daily cross-check analysis against live FIDS operations.</p>
                    </div>
                  ) : (
                    `No ${crossCheckCategoryFilter === 'INT' ? 'international' : crossCheckCategoryFilter === 'DOM' ? 'domestic' : ''} operational flight data found for cross-checking on ${selectedBriefingDate}.`
                  )}
                </div>
              ) : (
                filteredCrossCheckResults.map(res => (
                  <div key={res.id} className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-surface-container-low/30 rounded-2xl p-3 transition-colors">
                    <div className="space-y-1">
                      <div className="flex items-center gap-3">
                        <span className="text-base font-black text-primary tracking-wider">{res.flightNumber}</span>
                        <span className="text-xs font-bold text-on-surface-dim">{res.airlineName}</span>
                        {getStatusBadge(res.status)}
                      </div>
                      <p className="text-xs text-on-surface-dim">{res.notes}</p>
                    </div>

                    <div className="flex items-center gap-6 text-xs">
                      <div>
                        <div className="text-[10px] font-black uppercase text-on-surface-dim opacity-60">Scheduled STA/STD</div>
                        <div className="font-mono font-semibold">{res.scheduledSta} / {res.scheduledStd}</div>
                      </div>

                      <div>
                        <div className="text-[10px] font-black uppercase text-on-surface-dim opacity-60">Actual / FIDS Time</div>
                        <div className="font-mono font-semibold text-primary">{res.actualSta} / {res.actualStd}</div>
                      </div>

                      <div>
                        <div className="text-[10px] font-black uppercase text-on-surface-dim opacity-60">Scheduled Aircraft</div>
                        <div className="font-semibold">{res.scheduledAircraft}</div>
                      </div>

                      <div>
                        <div className="text-[10px] font-black uppercase text-on-surface-dim opacity-60">Actual Aircraft</div>
                        <div className="font-semibold text-primary">{res.actualAircraft}</div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: MARINE LOADING, AD-HOC MOVEMENTS & SEAPLANE PROJECTIONS (ADMIN-ONLY EDITABLE) */}
      {activeSubTab === 'projections' && (
        <div className="space-y-6">
          {!isAdmin && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-3 text-xs text-amber-400">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                <strong className="uppercase tracking-wider">Admin Edit Required:</strong> Only System Administrators can modify recurring or single-day non-scheduled fuel projections.
              </span>
            </div>
          )}

          {/* SECTION A: RECURRING BASELINE PROJECTIONS */}
          <div className="bg-surface-container-low border border-outline rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-on-surface flex items-center gap-2">
                  <Anchor className="w-4 h-4 text-primary" />
                  Marine Loading, Ad-Hoc Movements &amp; Seaplane Projections
                </h3>
                <p className="text-xs text-on-surface-dim mt-0.5">
                  Configure recurring baseline totals (Per Day / Weekly / Monthly) — saved live to Supabase and reflected immediately in the Forecast module.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 text-primary text-[11px] font-mono font-bold">
                  Baseline Non-Scheduled: {fmtCompactL(recurringDailyByChannel.marineLoading + recurringDailyByChannel.adhocMovements + recurringDailyByChannel.seaplane)} L/day
                </span>
                {upcomingSingleDayCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 text-[11px] font-mono font-bold">
                    +{upcomingSingleDayCount} Single-Day Entry(s)
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(
                [
                  {
                    key: 'marineLoading' as NonScheduledChannelKey,
                    title: 'Marine Loading (Barges)',
                    subtitle: 'Resort / vessel Jet A-1 loading',
                    accent: 'text-amber-500',
                    autoVal: HISTORICAL_CHANNEL_DAILY_DEFAULTS.MARINE_LOADING,
                    effectiveVal: recurringDailyByChannel.marineLoading,
                    setting: manualProjections.marineLoading,
                    defaultSingleMode: 'ADD' as SingleDayProjectionMode,
                  },
                  {
                    key: 'adhocMovements' as NonScheduledChannelKey,
                    title: 'Ad-Hoc Movements',
                    subtitle: 'Private jets & unscheduled charters (total)',
                    accent: 'text-purple-400',
                    autoVal: HISTORICAL_CHANNEL_DAILY_DEFAULTS.ADHOC,
                    effectiveVal: recurringDailyByChannel.adhocMovements,
                    setting: manualProjections.adhocMovements,
                    defaultSingleMode: 'OVERRIDE' as SingleDayProjectionMode,
                  },
                  {
                    key: 'seaplane' as NonScheduledChannelKey,
                    title: 'Seaplane Operations',
                    subtitle: 'TMA / Manta / IAS seaplane uplifts',
                    accent: 'text-indigo-400',
                    autoVal: HISTORICAL_CHANNEL_DAILY_DEFAULTS.SEAPLANE,
                    effectiveVal: recurringDailyByChannel.seaplane,
                    setting: manualProjections.seaplane,
                    defaultSingleMode: 'OVERRIDE' as SingleDayProjectionMode,
                  },
                ]
              ).map(ch => (
                <div key={ch.key} className="p-4 rounded-2xl bg-surface-dim/60 border border-outline/80 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-black text-on-surface">{ch.title}</div>
                      <div className="text-[10px] text-on-surface-dim">{ch.subtitle}</div>
                    </div>
                    <div className="flex bg-surface-dim p-0.5 rounded-xl border border-outline shadow-inner shrink-0">
                      {(['AUTO', 'MANUAL'] as const).map(m => (
                        <button
                          key={m}
                          type="button"
                          disabled={!isAdmin}
                          onClick={() => handleUpdateRecurringProjection(ch.key, { mode: m })}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                            ch.setting.mode === m ? 'kinetic-gradient-no-glow text-white' : 'text-on-surface-dim hover:text-on-surface'
                          }`}
                        >
                          {m === 'AUTO' ? 'Auto' : 'Manual'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {ch.setting.mode === 'MANUAL' ? (
                    <div className="grid grid-cols-5 gap-2">
                      <div className="col-span-3">
                        <label className="block text-[9px] font-bold uppercase text-on-surface-dim mb-1">
                          Projected Total (L)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={5000}
                          disabled={!isAdmin}
                          value={ch.setting.totalLiters || ''}
                          placeholder="e.g. 1500000"
                          onChange={e =>
                            handleUpdateRecurringProjection(ch.key, {
                              totalLiters: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl bg-surface border border-outline font-mono font-bold text-xs text-on-surface focus:border-primary outline-none disabled:opacity-60"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="block text-[9px] font-bold uppercase text-on-surface-dim mb-1">
                          Period
                        </label>
                        <select
                          disabled={!isAdmin}
                          value={ch.setting.period}
                          onChange={e =>
                            handleUpdateRecurringProjection(ch.key, {
                              period: e.target.value as ProjectionPeriod,
                            })
                          }
                          className="w-full min-h-[38px] px-2 py-1.5 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none disabled:opacity-60"
                        >
                          <option value="DAILY">Per Day</option>
                          <option value="WEEKLY">Weekly</option>
                          <option value="MONTHLY">Monthly</option>
                        </select>
                      </div>
                    </div>
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-surface border border-outline/60 text-[11px] text-on-surface-dim">
                      Auto live historical rate (~{fmtCompactL(ch.autoVal)} L/day default). Switch to <strong className="text-on-surface">Manual</strong> to override.
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-outline/50 text-[11px] font-mono">
                    <div>
                      <span className={`font-black ${ch.accent}`}>
                        {fmtCompactL(ch.effectiveVal)} L / day
                      </span>
                      <span className="text-on-surface-dim ml-2 text-[10px]">
                        (30d: {fmtCompactL(ch.effectiveVal * 30)} L)
                      </span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSingleDayId(null);
                          setSingleDayChannel(ch.key);
                          setSingleDayMode(ch.defaultSingleMode);
                          singleDayFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary text-[10px] font-sans font-bold transition-colors"
                        title={`Add a single-day projection for ${ch.title}`}
                      >
                        <Plus className="w-3 h-3" /> Single Day
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* SECTION B: SINGLE-DAY PROJECTIONS (SPECIFIC DATES) */}
          <div ref={singleDayFormRef} className="bg-surface-container-low border border-outline rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-on-surface flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-primary" />
                  Single-Day Projections (Specific Dates)
                </h3>
                <p className="text-xs text-on-surface-dim mt-0.5">
                  Schedule one-off Marine Loading barges, peak Ad-Hoc charter days, or Seaplane surges on exact dates. Applied directly on that date in Coming Sales and Stock Runway.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setShowPastSingleDays(v => !v)}
                  className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold transition-colors ${
                    showPastSingleDays
                      ? 'bg-primary/15 text-primary border-primary/30'
                      : 'bg-surface border-outline text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  {showPastSingleDays ? `Showing All (${(manualProjections.singleDayProjections || []).length})` : `Upcoming & Today (${upcomingSingleDayCount})`}
                </button>
                {isAdmin && pastSingleDayCount > 0 && (
                  <button
                    type="button"
                    onClick={handleClearPastSingleDayProjections}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-error/10 hover:bg-error/20 text-error border border-error/25 text-[11px] font-bold transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Clear {pastSingleDayCount} Past
                  </button>
                )}
              </div>
            </div>

            {/* Admin Add / Edit Single-Day Form */}
            {isAdmin && (
              <form
                onSubmit={handleSaveSingleDayProjection}
                className="p-4 rounded-2xl bg-surface-dim/60 border border-outline/80 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black uppercase tracking-wider text-primary">
                    {editingSingleDayId ? 'Edit Single-Day Projection' : 'Add Single-Day Projection'}
                  </span>
                  {editingSingleDayId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSingleDayId(null);
                        setSingleDayLiters('');
                        setSingleDayNotes('');
                      }}
                      className="text-[11px] font-bold text-on-surface-dim hover:text-on-surface"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
                  <div className="lg:col-span-3">
                    <label className="block text-[10px] font-bold uppercase text-on-surface-dim mb-1">
                      Fuel Stream
                    </label>
                    <select
                      value={singleDayChannel}
                      onChange={e => setSingleDayChannel(e.target.value as NonScheduledChannelKey)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-primary"
                    >
                      <option value="marineLoading">Marine Loading (Barges)</option>
                      <option value="adhocMovements">Ad-Hoc Movements</option>
                      <option value="seaplane">Seaplane Operations</option>
                    </select>
                  </div>

                  <div className="lg:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-on-surface-dim mb-1">
                      Date (MVT)
                    </label>
                    <input
                      type="date"
                      required
                      value={singleDayDate}
                      onChange={e => setSingleDayDate(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-surface border border-outline font-mono text-xs font-bold text-on-surface outline-none focus:border-primary"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-on-surface-dim mb-1">
                      Volume (Liters)
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      step={1000}
                      value={singleDayLiters}
                      onChange={e => setSingleDayLiters(e.target.value)}
                      placeholder="e.g. 180000"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-surface border border-outline font-mono text-xs font-bold text-on-surface outline-none focus:border-primary"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-on-surface-dim mb-1">
                      Application Mode
                    </label>
                    <select
                      value={singleDayMode}
                      onChange={e => setSingleDayMode(e.target.value as SingleDayProjectionMode)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-primary"
                    >
                      <option value="ADD">Add to Day (+)</option>
                      <option value="OVERRIDE">Replace Day Total</option>
                    </select>
                  </div>

                  <div className="lg:col-span-3">
                    <label className="block text-[10px] font-bold uppercase text-on-surface-dim mb-1">
                      Reference / Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={singleDayNotes}
                      onChange={e => setSingleDayNotes(e.target.value)}
                      placeholder="e.g. Resort Barge / VIP Charter"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-surface border border-outline text-xs text-on-surface outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-on-surface-dim font-mono">
                    {Number(singleDayLiters) > 0
                      ? `≈ ${Math.round(Number(singleDayLiters) / 1270).toLocaleString()} MT Jet A-1 · ${singleDayMode === 'ADD' ? 'Adds on top of recurring daily baseline' : 'Replaces recurring baseline on this date'}`
                      : 'Tip: Use "Add to Day (+)" for individual Marine barges so multiple barges on the same date sum automatically.'}
                  </span>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl kinetic-gradient text-white text-xs font-black uppercase tracking-wider shadow-premium active:scale-95 transition-all"
                  >
                    {editingSingleDayId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    {editingSingleDayId ? 'Update Projection' : 'Add Single-Day Projection'}
                  </button>
                </div>
              </form>
            )}

            {/* Single-Day Projections Table */}
            <div className="overflow-x-auto rounded-2xl border border-outline">
              <table className="min-w-[760px] w-full divide-y divide-outline text-left">
                <thead className="bg-surface-dim/50">
                  <tr>
                    <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Date (MVT)</th>
                    <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Stream</th>
                    <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Mode</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Entry Volume</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Day Stream Total</th>
                    <th className="px-4 py-3 text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Notes</th>
                    {isAdmin && (
                      <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="bg-surface-container-lowest divide-y divide-outline/60 text-xs">
                  {visibleSingleDayProjections.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 7 : 6} className="py-10 px-4 text-center text-on-surface-dim">
                        No {showPastSingleDays ? '' : 'upcoming '}single-day projections added yet.
                        {isAdmin ? ' Use the form above to schedule a Marine barge, Ad-Hoc surge, or Seaplane single-day uplift.' : ''}
                      </td>
                    </tr>
                  ) : (
                    visibleSingleDayProjections.map(entry => {
                      const isPast = entry.date < todayMvtStr;
                      const isToday = entry.date === todayMvtStr;
                      const diffDays = Math.round(
                        (new Date(`${entry.date}T00:00:00+05:00`).getTime() - new Date(`${todayMvtStr}T00:00:00+05:00`).getTime()) / 86400000
                      );
                      const dayTotal = resolveChannelLitersForDate(
                        manualProjections,
                        entry.date,
                        entry.channel,
                        recurringDailyByChannel[entry.channel]
                      ).liters;

                      const streamMeta =
                        entry.channel === 'marineLoading'
                          ? { label: 'Marine Loading', pill: 'bg-amber-500/15 text-amber-500 border-amber-500/25' }
                          : entry.channel === 'adhocMovements'
                          ? { label: 'Ad-Hoc Movements', pill: 'bg-purple-500/15 text-purple-400 border-purple-500/25' }
                          : { label: 'Seaplane Ops', pill: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/25' };

                      return (
                        <tr key={entry.id} className={`hover:bg-primary/[0.02] transition-colors ${isPast ? 'opacity-55' : ''}`}>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-on-surface">{entry.date}</span>
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                isPast
                                  ? 'bg-surface-dim text-on-surface-dim'
                                  : isToday
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-primary/15 text-primary'
                              }`}>
                                {isPast ? 'PAST' : isToday ? 'TODAY' : `IN ${diffDays}D`}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${streamMeta.pill}`}>
                              {streamMeta.label}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-md bg-surface-dim border border-outline text-[10px] font-mono font-bold text-on-surface-dim">
                              {entry.mode === 'OVERRIDE' ? 'SET TOTAL' : '+ ADD'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right font-mono">
                            <div className="font-black text-on-surface">{entry.liters.toLocaleString()} L</div>
                            <div className="text-[10px] text-on-surface-dim">~{Math.round(entry.liters / 1270).toLocaleString()} MT</div>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-right font-mono font-bold text-primary">
                            {dayTotal.toLocaleString()} L
                          </td>
                          <td className="px-4 py-3.5 text-on-surface-dim max-w-[240px] truncate" title={entry.notes || ''}>
                            {entry.notes || '—'}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-3.5 whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleEditSingleDayProjection(entry)}
                                  className="p-1.5 rounded-lg bg-surface-dim hover:bg-primary/15 text-on-surface-dim hover:text-primary transition-colors"
                                  title="Edit single-day projection"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSingleDayProjection(entry)}
                                  className="p-1.5 rounded-lg bg-surface-dim hover:bg-error/15 text-on-surface-dim hover:text-error transition-colors"
                                  title="Delete single-day projection"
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
            </div>
          </div>
        </div>
      )}

      {/* PRE-IMPORT PREVIEW MODAL */}
      {previewModalOpen && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/80 backdrop-blur-xl p-4 sm:p-6 overflow-y-auto">
          <div className="bg-surface border border-outline/60 rounded-3xl max-w-5xl w-full max-h-[90dvh] overflow-hidden flex flex-col shadow-2xl my-auto">
            <div className="p-5 sm:p-6 border-b border-outline/50 flex items-center justify-between bg-surface-container-low/40">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-on-surface flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-primary" />
                  Schedule Import Preview - {uploadFilename}
                </h3>
                <p className="text-xs text-on-surface-dim mt-0.5">
                  Review parsed rows before committing to system master database.
                </p>
              </div>
              <button onClick={() => setPreviewModalOpen(false)} className="p-2 rounded-xl hover:bg-surface-container transition-colors">
                <X className="w-5 h-5 text-on-surface-dim" />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1">
              {parseErrors.length > 0 && (
                <div className="p-4 rounded-2xl bg-error/10 border border-error/20 text-xs text-error space-y-1">
                  <div className="font-black uppercase tracking-wider flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" /> Parsing Notices & Warnings ({parseErrors.length})
                  </div>
                  <ul className="list-disc pl-5 space-y-1">
                    {parseErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="text-xs font-bold text-on-surface-dim flex items-center justify-between">
                <span>Parsed {parsedSchedules.length} valid flight schedule entries ready for import:</span>
                <span className="px-2.5 py-1 rounded-full bg-primary/10 text-primary text-[11px] font-black uppercase">
                  {parsedSchedules.filter(s => resolveScheduleDomestic(s)).length} Domestic / {parsedSchedules.filter(s => !resolveScheduleDomestic(s)).length} Intl
                </span>
              </div>

              <div className="border border-outline/40 rounded-2xl overflow-x-auto max-h-[50vh] overflow-y-auto">
                <table className="w-full text-left text-xs min-w-[700px]">
                  <thead className="sticky top-0 z-10 bg-surface-container-low font-black text-[10px] uppercase text-on-surface-dim border-b border-outline/40">
                    <tr>
                      <th className="p-3">Flight #</th>
                      <th className="p-3">Airline</th>
                      <th className="p-3">Route</th>
                      <th className="p-3">STA / STD</th>
                      <th className="p-3">Days</th>
                      <th className="p-3">Aircraft</th>
                      <th className="p-3 text-right">Est. Uplift</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline/30 font-medium">
                    {parsedSchedules.map((sch, i) => (
                      <tr key={i} className="hover:bg-surface-container-low/40 transition-colors">
                        <td className="p-3 font-bold text-primary">{sch.flightNumber}</td>
                        <td className="p-3 font-semibold">{scheduleImportService.normalizeAirlineName(sch.airlineName)}</td>
                        <td className="p-3">
                          {renderRouteBadge(sch)}
                        </td>
                        <td className="p-3 font-mono">{sch.sta || '--:--'} / {sch.std || '--:--'}</td>
                        <td className="p-3 font-mono">{sch.daysOfWeek.join(', ')}</td>
                        <td className="p-3">{sch.aircraftType}</td>
                        <td className="p-3 text-right font-mono font-bold text-success">{sch.estimatedUpliftLiters.toLocaleString()} L</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="p-5 sm:p-6 border-t border-outline/50 flex justify-end gap-3 bg-surface-container-low/40">
              <button
                onClick={() => setPreviewModalOpen(false)}
                className="px-5 py-2.5 rounded-xl border border-outline text-xs font-black uppercase tracking-wider text-on-surface hover:bg-surface-container transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmImport}
                disabled={parsedSchedules.length === 0}
                className="px-5 py-2.5 rounded-xl kinetic-gradient text-white text-xs font-black uppercase tracking-wider hover:scale-[1.02] active:scale-95 shadow-premium border-none disabled:opacity-50 transition-all"
              >
                Confirm & Save {parsedSchedules.length} Schedules
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ADD / EDIT MANUAL MODAL */}
      {modalOpen && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/80 backdrop-blur-xl p-4 sm:p-6 overflow-y-auto">
          <div className="bg-surface border border-outline/60 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-6 my-auto">
            <div className="flex items-center justify-between border-b border-outline/40 pb-4">
              <h3 className="text-sm font-black uppercase tracking-wider text-on-surface">
                {editingSchedule ? 'Edit International Schedule' : 'Add International Schedule'}
              </h3>
              <button onClick={() => setModalOpen(false)} className="p-2 rounded-xl hover:bg-surface-container">
                <X className="w-5 h-5 text-on-surface-dim" />
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Flight Number *</label>
                  <input
                    type="text"
                    required
                    value={flightNumber}
                    onChange={e => setFlightNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface uppercase focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Airline Name *</label>
                  <input
                    type="text"
                    required
                    value={airlineName}
                    onChange={e => setAirlineName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">IATA Code</label>
                  <input
                    type="text"
                    value={airlineCode}
                    onChange={e => setAirlineCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface uppercase focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Origin</label>
                  <input
                    type="text"
                    value={origin}
                    onChange={e => setOrigin(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface uppercase focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Destination</label>
                  <input
                    type="text"
                    value={destination}
                    onChange={e => setDestination(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface uppercase focus:border-primary"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-surface-container-low/70 border border-outline/50">
                <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-dim">
                  Auto-Classification by Destination
                </span>
                {classifyFlightScope({ origin, destination, flightNumber, airlineName }) === 'DOM' ? (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-secondary/15 text-secondary border border-secondary/30">
                    DOMESTIC (Maldives Airport)
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-primary/15 text-primary border border-primary/30">
                    INTERNATIONAL
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">STA (Arrival HH:mm)</label>
                  <ManualTimeInput
                    value={sta}
                    onChange={val => setSta(val)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline font-mono font-bold text-on-surface placeholder:text-on-surface-dim/40 focus:border-primary outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">STD (Departure HH:mm)</label>
                  <ManualTimeInput
                    value={std}
                    onChange={val => setStd(val)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline font-mono font-bold text-on-surface placeholder:text-on-surface-dim/40 focus:border-primary outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1.5">Operating Days of Week</label>
                <div className="flex gap-2">
                  {[
                    { d: 1, l: 'Mon' }, { d: 2, l: 'Tue' }, { d: 3, l: 'Wed' },
                    { d: 4, l: 'Thu' }, { d: 5, l: 'Fri' }, { d: 6, l: 'Sat' }, { d: 7, l: 'Sun' }
                  ].map(item => {
                    const selected = daysOfWeek.includes(item.d);
                    return (
                      <button
                        type="button"
                        key={item.d}
                        onClick={() => toggleDayOfWeek(item.d)}
                        className={`flex-1 py-2 rounded-xl text-[10px] font-black uppercase border transition-all ${
                          selected 
                            ? 'kinetic-gradient text-white border-transparent shadow-sm' 
                            : 'bg-surface-container-low text-on-surface-dim border-outline opacity-50'
                        }`}
                      >
                        {item.l}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Aircraft Type</label>
                  <input
                    type="text"
                    required
                    value={aircraftType}
                    onChange={e => setAircraftType(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Est. Uplift (Liters)</label>
                  <input
                    type="number"
                    required
                    value={estimatedUpliftLiters}
                    onChange={e => setEstimatedUpliftLiters(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface focus:border-primary font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Effective From</label>
                  <input
                    type="date"
                    required
                    value={effectiveFrom}
                    onChange={e => setEffectiveFrom(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim mb-1">Effective To</label>
                  <input
                    type="date"
                    required
                    value={effectiveTo}
                    onChange={e => setEffectiveTo(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-on-surface focus:border-primary"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-outline/40">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-5 py-2.5 rounded-xl border border-outline text-xs font-black uppercase tracking-wider text-on-surface hover:bg-surface-container"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl kinetic-gradient text-white text-xs font-black uppercase tracking-wider hover:scale-[1.02] active:scale-95 shadow-premium border-none"
                >
                  Save Schedule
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
