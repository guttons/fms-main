import { useMemo } from 'react';
import { useOperationalData, BriefingShift } from '../context/OperationalDataContext';
import { useFuelDispatch } from './useFuelDispatch';
import { serverTimeService } from '../services/serverTimeService';
import { MOCK_USERS } from '../constants';
import {
  User,
  EquipmentType,
  EquipmentStatus,
  isDomesticFlight,
  cleanRemarks,
} from '../types';

export type TvFlightStatus =
  | 'IN PROGRESS'
  | 'FUEL REQ'
  | 'NO FUEL'
  | 'COMPLETED'
  | 'DEPARTED'
  | 'DELAYED'
  | 'LANDED'
  | 'BOARDING'
  | 'POSITIONED'
  | 'CHANGED'
  | 'SCHEDULED';

export interface TvIntlFlight {
  id: string;
  flightNumber: string;
  airlineCode: string;
  destinationCode: string;
  route: string;
  aircraftType: string;
  aircraftReg: string;
  stand: string;
  sta: string;
  eta: string;
  isStaOvernight: boolean;
  isEtaDelayed: boolean;
  std: string;
  etd: string;
  isEtdDelayed: boolean;
  delayMins: number;
  operatorName: string;
  officerName: string;
  teamLabel: string;
  equipmentUsage: 'HYDRANT' | 'REFUELLER';
  vehicleId?: string;
  displayStatus: TvFlightStatus;
  fidsStatus: string;
  dispatchStatus: 'REQUEST_FUELING' | 'NO_FUEL' | null;
  dispatchAcked: boolean;
  dispatchTime: string;
  dispatchAckTime: string;
  frtFor?: string;
  isAdhoc: boolean;
  volumeUplifted?: number;
  remarks: string;
}

export interface TvDomFlight {
  id: string;
  flightNumber: string;
  airlineCode: string;
  destinationCode: string;
  std: string;
  etd: string;
  isEtdDelayed: boolean;
  regFull: string;
  regShort: string;
  aircraftType: string;
  stand: string;
  remarks: string;
  assignedTeam: string;
  vehicleId?: string;
  displayStatus: TvFlightStatus;
  fidsStatus: string;
  dispatchStatus: 'REQUEST_FUELING' | 'NO_FUEL' | null;
  dispatchAcked: boolean;
  dispatchTime: string;
  dispatchAckTime: string;
  volumeUplifted?: number;
}

export interface TvTickerItem {
  id: string;
  kind: 'delay' | 'fuel_req' | 'briefing' | 'diesel' | 'command' | 'info';
  airlineCode?: string;
  label: string;
  highlight?: string;
}

const SHIFT_CONFIG: Record<
  BriefingShift,
  { start: string; end: string; startMin: number; endMin: number; crossesMidnight: boolean; nextBriefing: string }
> = {
  Morning: { start: '07:30', end: '16:00', startMin: 7 * 60 + 30, endMin: 16 * 60, crossesMidnight: false, nextBriefing: '15:05' },
  Evening: { start: '15:00', end: '23:30', startMin: 15 * 60, endMin: 23 * 60 + 30, crossesMidnight: false, nextBriefing: '22:35' },
  Night: { start: '22:30', end: '08:30', startMin: 22 * 60 + 30, endMin: 8 * 60 + 30, crossesMidnight: true, nextBriefing: '07:35' },
};

function normalizeFlightNo(fn?: string): string {
  return (fn || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
}

function parseMinutes(timeVal?: string): number | null {
  if (!timeVal || timeVal === '--:--' || timeVal === '-' || timeVal === 'N/A' || timeVal === 'DEP') return null;
  const s = String(timeVal).trim();
  if (s.includes('T')) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      return p.hour * 60 + p.minute;
    }
  }
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (isNaN(h) || isNaN(min) || h > 23 || min > 59) return null;
  return h * 60 + min;
}

function formatTimeHHMM(timeVal?: string): string {
  if (!timeVal) return '';
  const s = String(timeVal).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
  return '';
}

function minuteDiffWrap(laterMin: number, earlierMin: number): number {
  let diff = laterMin - earlierMin;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}

function extractDestinationCode(route?: string, extDestCode?: string, extDest?: string): string {
  if (extDestCode && /^[A-Z]{3}$/i.test(extDestCode.trim())) {
    return extDestCode.trim().toUpperCase();
  }
  if (route) {
    const cleaned = route.replace(/➔|->|—|–/g, ' ').trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
      const tok = parts[i].replace(/[^A-Z]/gi, '').toUpperCase();
      if (tok.length === 3 && tok !== 'MLE') return tok;
    }
    if (parts.length > 0) {
      return parts[parts.length - 1].slice(0, 3).toUpperCase();
    }
  }
  if (extDest) {
    const m = extDest.match(/\(([A-Z]{3})\)/i);
    if (m) return m[1].toUpperCase();
    return extDest.trim().slice(0, 3).toUpperCase();
  }
  return '---';
}

function formatAviationStaffName(rawName?: string): string {
  if (!rawName) return '';
  const cleaned = rawName.trim();
  if (!cleaned || cleaned.startsWith('--') || cleaned.toLowerCase() === 'unassigned') return '';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].toUpperCase();
  // Shorten common Maldivian first names neatly for high-density aviation boards
  const first = parts[0].toUpperCase();
  const second = parts[1].toUpperCase();
  const abbrevMap: Record<string, string> = {
    MOHAMED: 'M.',
    AHMED: 'A.',
    HASSAN: 'H.',
    HUSSAIN: 'H.',
    IBRAHIM: 'I.',
    ABDULLA: 'A.',
    ABDUL: 'A.',
    ISMAIL: 'I.',
    MOOSA: 'M.',
  };
  if (abbrevMap[first] && parts.length >= 2) {
    return `${abbrevMap[first]}${second}`;
  }
  return `${first} ${second}`.slice(0, 14);
}

function formatDomRegShort(reg?: string): string {
  if (!reg) return '—';
  const cleaned = reg.trim().toUpperCase();
  if (!cleaned || cleaned === '8Q-TBA' || cleaned === 'TBA' || cleaned.startsWith('8Q-DOM')) return '—';
  // 8Q-IAY -> Y, 8Q-VAK -> K (classic MACL domestic reg tail letter if 8Q-xxx)
  if (/^8Q-[A-Z0-9]{3}$/.test(cleaned)) {
    return cleaned.slice(-1);
  }
  return cleaned.length <= 6 ? cleaned : cleaned.slice(-3);
}

export function useItpTvData(
  user: User,
  epochMs: number,
  shiftOverride: BriefingShift | 'AUTO',
  scopeMode: 'SHIFT' | 'FULL_DAY' = 'SHIFT'
) {
  const {
    tanks = [],
    equipment = [],
    briefingInfo,
    flightJobs = [],
    rawFlightJobs = [],
    externalFlights = [],
    domesticFlights = [],
    alerts = [],
    staff = [],
    domesticAssignments = [],
    selectedBriefingShift,
    selectedBriefingDate,
    serviceTankId,
    flightLogs = [],
    bridgingLogs = [],
    delayLogs = [],
    qcSamplingLogs = [],
    getDailyQcStatus,
  } = useOperationalData();

  const { getDispatchState } = useFuelDispatch(user);

  return useMemo(() => {
    const mvtParts = serverTimeService.getMaldivesParts(epochMs);
    const todayStr = serverTimeService.formatMaldivesDate(epochMs);
    const opDate = selectedBriefingDate || todayStr;
    const yesterdayDate = serverTimeService.formatMaldivesDate(epochMs - 86400 * 1000);

    // Determine effective shift
    const nowMins = mvtParts.hour * 60 + mvtParts.minute;
    const autoShift: BriefingShift =
      nowMins >= 7 * 60 + 30 && nowMins < 15 * 60
        ? 'Morning'
        : nowMins >= 15 * 60 && nowMins < 22 * 60 + 30
        ? 'Evening'
        : 'Night';
    const activeShift: BriefingShift =
      shiftOverride === 'AUTO' ? (selectedBriefingShift || autoShift) : shiftOverride;
    const shiftCfg = SHIFT_CONFIG[activeShift];

    // Shift Progress & Remaining HH:MM
    const totalShiftMins = shiftCfg.crossesMidnight
      ? 1440 - shiftCfg.startMin + shiftCfg.endMin
      : shiftCfg.endMin - shiftCfg.startMin;
    let elapsedMins = 0;
    if (shiftCfg.crossesMidnight) {
      if (nowMins >= shiftCfg.startMin) elapsedMins = nowMins - shiftCfg.startMin;
      else if (nowMins <= shiftCfg.endMin) elapsedMins = 1440 - shiftCfg.startMin + nowMins;
      else elapsedMins = 0;
    } else {
      elapsedMins = nowMins - shiftCfg.startMin;
    }
    const clampedElapsed = Math.max(0, Math.min(totalShiftMins, elapsedMins));
    const shiftProgressPct = Math.round((clampedElapsed / totalShiftMins) * 100);
    const remMins = Math.max(0, totalShiftMins - clampedElapsed);
    const shiftRemainingLabel = `${String(Math.floor(remMins / 60)).padStart(2, '0')}:${String(remMins % 60).padStart(2, '0')}`;

    const staffPool = staff && staff.length > 0 ? staff : MOCK_USERS;
    const resolveStaffName = (idOrName?: string): string => {
      if (!idOrName) return '';
      const clean = String(idOrName).trim();
      if (!clean || clean.startsWith('--') || /^u\d+b?$/i.test(clean)) return '';
      const found = staffPool.find(
        s => s.id === clean || s.name.toLowerCase() === clean.toLowerCase() || (s as any).employeeId?.toLowerCase() === clean.toLowerCase()
      );
      return formatAviationStaffName(found ? found.name : clean);
    };

    const isInActiveShift = (depTime?: string): boolean => {
      if (scopeMode === 'FULL_DAY') return true;
      if (!depTime) return true;
      const t = formatTimeHHMM(depTime);
      if (!t) return true;
      if (shiftCfg.crossesMidnight) {
        return t >= shiftCfg.start || t <= shiftCfg.end;
      }
      return t >= shiftCfg.start && t <= shiftCfg.end;
    };

    // Build lookup maps for external FIDS flights (departures & arrivals)
    const extDepMap = new Map<string, any>();
    const extArrList: any[] = [];
    (externalFlights || []).forEach((ef: any) => {
      if (!ef || !ef.flightNumber) return;
      const fDate = ef.date ? String(ef.date).split('T')[0] : opDate;
      if (fDate && fDate !== opDate) return;
      if (ef.type === 'arrival') {
        extArrList.push(ef);
      } else {
        extDepMap.set(normalizeFlightNo(ef.flightNumber), ef);
      }
    });

    // Build lookup for flightLogs on opDate & yesterday
    const getLogDate = (log: any): string => {
      if (log.operationalDate) return String(log.operationalDate).split('T')[0];
      if (log.timestampFinalEnd) return String(log.timestampFinalEnd).split('T')[0];
      if (log.timestampStart) return String(log.timestampStart).split('T')[0];
      if (log.created_at) return String(log.created_at).split('T')[0];
      return '';
    };

    const isValidFlightLog = (log: any): boolean => {
      if (!log) return false;
      if (log.intDom === 'VOID') return false;
      if (log.logType && log.logType !== 'FLIGHT') return false;
      const airlineStr = String(log.airline || log.co || log.remarks || '').toUpperCase();
      if (airlineStr.includes('CANCELLED DELIVERY')) return false;
      return true;
    };

    const todayLogs = (flightLogs || []).filter(
      l => isValidFlightLog(l) && getLogDate(l) === opDate
    );
    const completedTodayLogs = todayLogs.filter(l => l.status === 'COMPLETED' && (l.volume || 0) > 0);
    const yesterdayCompletedLogs = (flightLogs || []).filter(
      l => isValidFlightLog(l) && l.status === 'COMPLETED' && (l.volume || 0) > 0 && getLogDate(l) === yesterdayDate
    );

    const logByFlightMap = new Map<string, any>();
    todayLogs.forEach(l => {
      const key = normalizeFlightNo(l.flightNumber);
      if (!key) return;
      const existing = logByFlightMap.get(key);
      if (!existing || l.status === 'COMPLETED' || (l.status === 'IN_PROGRESS' && existing.status !== 'COMPLETED')) {
        logByFlightMap.set(key, l);
      }
    });

    const isAdhocCheck = (f: any): boolean => {
      if (!f) return false;
      if (f.isAdhoc) return true;
      if (typeof f.id === 'string' && f.id.startsWith('ah-')) return true;
      const k = normalizeFlightNo(f.flightNumber);
      return (briefingInfo?.staffAssignments?.adhocFlights || []).some(
        (af: any) => af && normalizeFlightNo(af.flightNumber) === k
      );
    };

    // ── 1. Build International & Ad-Hoc Flights ──────────────────────────────
    const intlMap = new Map<string, any>();
    const rawJobMap = new Map<string, any>();
    (rawFlightJobs || []).forEach(j => {
      const d = j.date ? String(j.date).split('T')[0] : '';
      if (d && d !== opDate) return;
      rawJobMap.set(normalizeFlightNo(j.flightNumber), j);
    });
    const liveJobMap = new Map<string, any>();
    (flightJobs || []).forEach(j => {
      const d = j.date ? String(j.date).split('T')[0] : '';
      if (d && d !== opDate) return;
      liveJobMap.set(normalizeFlightNo(j.flightNumber), j);
    });

    const ingestIntl = (item: any, isAdhocFlag = false) => {
      if (!item || !item.flightNumber) return;
      if (!isAdhocFlag && isDomesticFlight(item)) return;
      const d = item.date ? String(item.date).split('T')[0] : '';
      if (d && d !== opDate) return;
      const statusUpper = String(item.status || '').toUpperCase();
      const fidsUpper = String(item.fidsStatus || '').toUpperCase();
      if (statusUpper.includes('CANCEL') || fidsUpper.includes('CANCEL')) return;

      const key = normalizeFlightNo(item.flightNumber);
      if (!key) return;

      const prev = intlMap.get(key) || {};
      const liveJ = liveJobMap.get(key);
      const rawJ = rawJobMap.get(key);
      const extDep = extDepMap.get(key);

      const std = formatTimeHHMM(rawJ?.std || liveJ?.std || prev.std || item.std || extDep?.scheduledTime || item.scheduledTime);
      if (!isAdhocFlag && std && !isInActiveShift(std) && liveJ?.status !== 'IN_PROGRESS' && rawJ?.status !== 'IN_PROGRESS') {
        return;
      }

      const sta = formatTimeHHMM(rawJ?.sta || liveJ?.sta || prev.sta || item.sta);
      const eta = formatTimeHHMM(rawJ?.eta || liveJ?.eta || prev.eta || item.eta);
      const tobt = formatTimeHHMM(rawJ?.tobt || liveJ?.tobt || prev.tobt || item.tobt);
      const extEtd = formatTimeHHMM(extDep?.estimatedTime);
      const etd = tobt || extEtd || std;

      const equipmentUsage: 'HYDRANT' | 'REFUELLER' =
        (rawJ?.equipmentUsage || liveJ?.equipmentUsage || prev.equipmentUsage || item.equipmentUsage) === 'REFUELLER'
          ? 'REFUELLER'
          : 'HYDRANT';

      const assignedTo =
        (rawJ?.assignedTo ?? liveJ?.assignedTo ?? prev.assignedTo ?? item.assignedTo) || '';
      const rawOfficer =
        (rawJ?.assignedOfficer ?? liveJ?.assignedOfficer ?? prev.assignedOfficer ?? item.assignedOfficer) || '';
      const assignedOfficer = equipmentUsage === 'REFUELLER' || isAdhocFlag ? rawOfficer : rawOfficer;

      const mergedEntry = {
        ...prev,
        ...item,
        id: rawJ?.id || liveJ?.id || prev.id || item.id || `tv-intl-${key}`,
        flightNumber: (item.flightNumber || prev.flightNumber || '').trim().toUpperCase(),
        sta,
        eta,
        std,
        etd,
        stand: (rawJ?.stand && rawJ.stand !== '---' ? rawJ.stand : '') ||
          (liveJ?.stand && liveJ.stand !== '---' ? liveJ.stand : '') ||
          (item.stand && item.stand !== '---' ? item.stand : '') ||
          extDep?.gate ||
          prev.stand ||
          'TBA',
        route: rawJ?.route || liveJ?.route || item.route || prev.route || '',
        extDestCode: extDep?.destinationCode || prev.extDestCode,
        extDest: extDep?.destination || prev.extDest,
        aircraftType: rawJ?.aircraftType || liveJ?.aircraftType || item.aircraftType || prev.aircraftType || '',
        aircraftReg: rawJ?.aircraftReg || liveJ?.aircraftReg || item.aircraftReg || prev.aircraftReg || '',
        assignedTo,
        assignedOfficer,
        equipmentUsage,
        vehicleId: rawJ?.vehicleId || liveJ?.vehicleId || item.vehicleId || prev.vehicleId || '',
        fidsStatus: extDep?.status || item.fidsStatus || liveJ?.fidsStatus || prev.fidsStatus || '',
        jobStatus: rawJ?.status || liveJ?.status || item.status || prev.jobStatus || 'PENDING',
        frtFor: formatTimeHHMM(rawJ?.frtFor || liveJ?.frtFor || item.frtFor || prev.frtFor || rawJ?.frtAirline || liveJ?.frtAirline || rawJ?.frtAocc || liveJ?.frtAocc),
        remarks: cleanRemarks(rawJ?.remarks || liveJ?.remarks || item.remarks || prev.remarks),
        isAdhoc: isAdhocFlag || isAdhocCheck(item) || prev.isAdhoc || false,
      };
      intlMap.set(key, mergedEntry);
    };

    (flightJobs || []).forEach(fj => {
      const isDep = fj.type ? fj.type === 'departure' : !!fj.std;
      if (!isDomesticFlight(fj) && !isAdhocCheck(fj) && isDep) ingestIntl(fj, false);
    });
    (briefingInfo?.staffAssignments?.frozenFlights?.intl || []).forEach((ff: any) => ingestIntl(ff, false));
    (briefingInfo?.staffAssignments?.adhocFlights || [])
      .filter((af: any) => af && af.id !== 'ah1' && af.id !== 'ah2')
      .forEach((af: any) => ingestIntl(af, true));

    const intlFlights: TvIntlFlight[] = Array.from(intlMap.values())
      .map((f): TvIntlFlight => {
        const key = normalizeFlightNo(f.flightNumber);
        const log = logByFlightMap.get(key);
        const ds = getDispatchState(f);

        const staMin = parseMinutes(f.sta);
        const etaMin = parseMinutes(f.eta);
        const stdMin = parseMinutes(f.std);
        const etdMin = parseMinutes(f.etd);

        const isEtaDelayed = staMin !== null && etaMin !== null && minuteDiffWrap(etaMin, staMin) >= 5;
        const delayMins = stdMin !== null && etdMin !== null ? minuteDiffWrap(etdMin, stdMin) : 0;
        const isEtdDelayed = delayMins >= 5;

        const fidsUp = String(f.fidsStatus || '').toUpperCase();
        const isLogDone = log?.status === 'COMPLETED';
        const isLogActive = log?.status === 'IN_PROGRESS' || f.jobStatus === 'IN_PROGRESS';

        let displayStatus: TvFlightStatus = 'SCHEDULED';
        if (isLogActive) {
          displayStatus = 'IN PROGRESS';
        } else if (ds.dispatchStatus === 'NO_FUEL') {
          displayStatus = 'NO FUEL';
        } else if (fidsUp.includes('DEPART')) {
          displayStatus = 'DEPARTED';
        } else if (isLogDone) {
          displayStatus = 'COMPLETED';
        } else if (ds.dispatchStatus === 'REQUEST_FUELING') {
          displayStatus = 'FUEL REQ';
        } else if (fidsUp.includes('DELAY') || delayMins >= 15) {
          displayStatus = 'DELAYED';
        } else if (fidsUp.includes('LAND') || fidsUp.includes('ARRIV')) {
          displayStatus = 'LANDED';
        } else if (fidsUp.includes('BOARD') || fidsUp.includes('GATE') || fidsUp.includes('FINAL')) {
          displayStatus = 'BOARDING';
        } else if (fidsUp.includes('CHANG')) {
          displayStatus = 'CHANGED';
        } else {
          displayStatus = 'SCHEDULED';
        }

        const opName = resolveStaffName(f.assignedTo);
        const offName = resolveStaffName(f.assignedOfficer);
        const teamParts = [opName, offName].filter(Boolean);
        const teamLabel = teamParts.length > 0 ? teamParts.join(' / ') : 'UNASSIGNED';

        const airlineCode = f.flightNumber.replace(/\s+/g, '').slice(0, 2).toUpperCase();

        return {
          id: f.id,
          flightNumber: f.flightNumber,
          airlineCode,
          destinationCode: extractDestinationCode(f.route, f.extDestCode, f.extDest),
          route: f.route || '',
          aircraftType: f.aircraftType || '',
          aircraftReg: f.aircraftReg && f.aircraftReg !== '8Q-TBA' ? f.aircraftReg : '',
          stand: String(f.stand || 'TBA').toUpperCase(),
          sta: f.sta || '',
          eta: f.eta || '',
          isStaOvernight: !f.sta,
          isEtaDelayed,
          std: f.std || '--:--',
          etd: f.etd || f.std || '--:--',
          isEtdDelayed,
          delayMins,
          operatorName: opName,
          officerName: offName,
          teamLabel,
          equipmentUsage: f.equipmentUsage,
          vehicleId: (log?.vehicleId || f.vehicleId || '').toUpperCase() || undefined,
          displayStatus,
          fidsStatus: fidsUp,
          dispatchStatus: ds.dispatchStatus,
          dispatchAcked: ds.isDispatchAcknowledged,
          dispatchTime: ds.dispatchRequestedTime,
          dispatchAckTime: ds.dispatchAcknowledgedTime,
          frtFor: f.frtFor || undefined,
          isAdhoc: !!f.isAdhoc,
          volumeUplifted: isLogDone ? log?.volume : undefined,
          remarks: f.remarks || '',
        };
      })
      .sort((a, b) => (a.std || '99:99').localeCompare(b.std || '99:99'));

    // ── 2. Build Domestic Flights ────────────────────────────────────────────
    const domMap = new Map<string, any>();
    const ingestDom = (item: any) => {
      if (!item || !item.flightNumber) return;
      const d = item.date ? String(item.date).split('T')[0] : '';
      if (d && d !== opDate) return;
      const statusUpper = String(item.status || '').toUpperCase();
      const fidsUpper = String(item.fidsStatus || '').toUpperCase();
      if (statusUpper.includes('CANCEL') || fidsUpper.includes('CANCEL')) return;

      const isDep = item.type ? item.type === 'departure' : true;
      if (!isDep) return;

      const key = normalizeFlightNo(item.flightNumber);
      if (!key) return;
      const prev = domMap.get(key) || {};
      const liveJ = liveJobMap.get(key);
      const rawJ = rawJobMap.get(key);
      const extDep = extDepMap.get(key);

      const std = formatTimeHHMM(rawJ?.std || liveJ?.std || prev.std || item.std || extDep?.scheduledTime || item.scheduledTime);
      if (std && !isInActiveShift(std) && liveJ?.status !== 'IN_PROGRESS' && rawJ?.status !== 'IN_PROGRESS') {
        return;
      }
      const etd = formatTimeHHMM(rawJ?.tobt || liveJ?.tobt || extDep?.estimatedTime) || std;

      domMap.set(key, {
        ...prev,
        ...item,
        id: rawJ?.id || liveJ?.id || prev.id || item.id || `tv-dom-${key}`,
        flightNumber: (item.flightNumber || prev.flightNumber || '').trim().toUpperCase(),
        std,
        etd,
        aircraftReg: rawJ?.aircraftReg || liveJ?.aircraftReg || item.aircraftReg || prev.aircraftReg || '',
        aircraftType: rawJ?.aircraftType || liveJ?.aircraftType || item.aircraftType || prev.aircraftType || '',
        stand: rawJ?.stand || liveJ?.stand || item.stand || extDep?.gate || prev.stand || 'DOM',
        route: rawJ?.route || liveJ?.route || item.route || prev.route || '',
        extDestCode: extDep?.destinationCode || prev.extDestCode,
        extDest: extDep?.destination || prev.extDest,
        assignedTeam: item.assignedTeam || prev.assignedTeam || '',
        vehicleId: rawJ?.vehicleId || liveJ?.vehicleId || item.vehicleId || prev.vehicleId || '',
        fidsStatus: extDep?.status || item.fidsStatus || prev.fidsStatus || '',
        jobStatus: rawJ?.status || liveJ?.status || item.status || prev.jobStatus || 'PENDING',
        remarks: cleanRemarks(rawJ?.remarks || liveJ?.remarks || item.remarks || prev.remarks),
      });
    };

    (domesticFlights || []).forEach(df => ingestDom(df));
    (briefingInfo?.staffAssignments?.frozenFlights?.domestic || []).forEach((ff: any) => ingestDom(ff));
    (flightJobs || []).forEach(fj => {
      if (isDomesticFlight(fj) && fj.status === 'IN_PROGRESS') ingestDom(fj);
    });

    const domFlights: TvDomFlight[] = Array.from(domMap.values())
      .map((f): TvDomFlight => {
        const key = normalizeFlightNo(f.flightNumber);
        const log = logByFlightMap.get(key);
        const ds = getDispatchState({ ...f, isDomestic: true });
        const stdMin = parseMinutes(f.std);
        const etdMin = parseMinutes(f.etd);
        const delayMins = stdMin !== null && etdMin !== null ? minuteDiffWrap(etdMin, stdMin) : 0;
        const isEtdDelayed = delayMins >= 5;
        const fidsUp = String(f.fidsStatus || '').toUpperCase();
        const isLogDone = log?.status === 'COMPLETED';
        const isLogActive = log?.status === 'IN_PROGRESS' || f.jobStatus === 'IN_PROGRESS';

        let displayStatus: TvFlightStatus = 'SCHEDULED';
        if (isLogActive) displayStatus = 'IN PROGRESS';
        else if (ds.dispatchStatus === 'NO_FUEL') displayStatus = 'NO FUEL';
        else if (isLogDone) displayStatus = 'COMPLETED';
        else if (ds.dispatchStatus === 'REQUEST_FUELING') displayStatus = 'FUEL REQ';
        else if (fidsUp.includes('DEPART')) displayStatus = 'DEPARTED';
        else if (fidsUp.includes('DELAY') || delayMins >= 15) displayStatus = 'DELAYED';
        else if (fidsUp.includes('POSIT')) displayStatus = 'POSITIONED';
        else if (fidsUp.includes('LAND') || fidsUp.includes('ARRIV')) displayStatus = 'LANDED';
        else if (fidsUp.includes('BOARD')) displayStatus = 'BOARDING';
        else displayStatus = 'SCHEDULED';

        const airlineCode = f.flightNumber.replace(/\s+/g, '').slice(0, 2).toUpperCase();
        return {
          id: f.id,
          flightNumber: f.flightNumber,
          airlineCode,
          destinationCode: extractDestinationCode(f.route, f.extDestCode, f.extDest),
          std: f.std || '--:--',
          etd: f.etd || f.std || '--:--',
          isEtdDelayed,
          regFull: f.aircraftReg || '',
          regShort: formatDomRegShort(f.aircraftReg),
          aircraftType: f.aircraftType || '',
          stand: String(f.stand || 'DOM').toUpperCase(),
          remarks: f.remarks || (isEtdDelayed && f.etd ? `Departure time changed to ${f.etd}` : ''),
          assignedTeam: f.assignedTeam || '',
          vehicleId: (log?.vehicleId || f.vehicleId || '').toUpperCase() || undefined,
          displayStatus,
          fidsStatus: fidsUp,
          dispatchStatus: ds.dispatchStatus,
          dispatchAcked: ds.isDispatchAcknowledged,
          dispatchTime: ds.dispatchRequestedTime,
          dispatchAckTime: ds.dispatchAcknowledgedTime,
          volumeUplifted: isLogDone ? log?.volume : undefined,
        };
      })
      .sort((a, b) => (a.std || '99:99').localeCompare(b.std || '99:99'));

    // ── 3. KPI Metrics (Volume, Refuelings, Next Hr Arr/Dep, Turnaround OTP) ─
    let todayTotalVol = 0;
    let todayIntlVol = 0;
    let todayDomVol = 0;
    let todayAdhocVol = 0;
    let todayRfVol = 0;
    let todayHdVol = 0;
    let todayIntlCompleted = 0;
    let todayDomCompleted = 0;
    let todayAdhocCompleted = 0;
    const usedRfUnits = new Set<string>();
    const usedHdUnits = new Set<string>();

    completedTodayLogs.forEach(l => {
      const vol = l.volume || 0;
      todayTotalVol += vol;
      const vid = (l.vehicleId || '').trim().toUpperCase();
      const isHd = l.equipmentUsage === 'HYDRANT' || vid.startsWith('HD');
      if (isHd) {
        todayHdVol += vol;
        if (vid) usedHdUnits.add(vid);
      } else {
        todayRfVol += vol;
        if (vid) usedRfUnits.add(vid);
      }
      if (l.isAdhoc) {
        todayAdhocVol += vol;
        todayAdhocCompleted++;
      } else if (isDomesticFlight(l) || l.intDom === 'DOM') {
        todayDomVol += vol;
        todayDomCompleted++;
      } else {
        todayIntlVol += vol;
        todayIntlCompleted++;
      }
    });

    const yesterdayTotalVol = yesterdayCompletedLogs.reduce((sum, l) => sum + (l.volume || 0), 0);
    const yesterdayRefuelings = yesterdayCompletedLogs.length;

    const activeFuelingCount =
      intlFlights.filter(f => f.displayStatus === 'IN PROGRESS').length +
      domFlights.filter(f => f.displayStatus === 'IN PROGRESS').length;

    // Next Hour Arrivals & Departures (60-minute rolling MVT window)
    const isInNextHour = (timeStr?: string): boolean => {
      const m = parseMinutes(timeStr);
      if (m === null) return false;
      const diff = minuteDiffWrap(m, nowMins);
      return diff >= 0 && diff <= 60;
    };

    const nextHrArrSet = new Set<string>();
    const nextHrDepSet = new Set<string>();
    extArrList.forEach(ef => {
      if (String(ef.status || '').toUpperCase().includes('CANCEL')) return;
      const t = ef.estimatedTime || ef.scheduledTime;
      if (isInNextHour(t)) nextHrArrSet.add(normalizeFlightNo(ef.flightNumber));
    });
    intlFlights.forEach(f => {
      if (isInNextHour(f.eta || f.sta)) nextHrArrSet.add(normalizeFlightNo(f.flightNumber));
      if (isInNextHour(f.etd || f.std)) nextHrDepSet.add(normalizeFlightNo(f.flightNumber));
    });
    domFlights.forEach(f => {
      if (isInNextHour(f.etd || f.std)) nextHrDepSet.add(normalizeFlightNo(f.flightNumber));
    });

    const nextHrEndMins = (nowMins + 60) % 1440;
    const nextHrWindowLabel = `${String(mvtParts.hour).padStart(2, '0')}:${String(mvtParts.minute).padStart(2, '0')}–${String(Math.floor(nextHrEndMins / 60)).padStart(2, '0')}:${String(nextHrEndMins % 60).padStart(2, '0')}`;

    // Turnaround OTP & Avg Turnaround (matching Dashboard.tsx logic)
    let onTimeCount = 0;
    let delayedOtpCount = 0;
    let criticalOtpCount = 0;
    const tatDurations: number[] = [];

    completedTodayLogs.forEach(log => {
      const startIso = log.timestampArrived || log.timestampStart;
      const endIso = log.timestampClearance || log.timestampFinalEnd || log.timestampInitialEnd;
      if (startIso && endIso) {
        const mins = (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000;
        if (mins > 0 && mins < 480) tatDurations.push(mins);
      }

      const key = normalizeFlightNo(log.flightNumber);
      const hasAoccDelay = (delayLogs || []).some(
        d => d && normalizeFlightNo(d.flightNumber) === key && (!d.date || d.date === opDate)
      );
      if (hasAoccDelay) {
        criticalOtpCount++;
        return;
      }

      const targetTime = log.tobt || log.std;
      const clearanceTime = log.timestampClearance || log.timestampFinalEnd;
      const targetMin = parseMinutes(targetTime);
      const clearMin = parseMinutes(clearanceTime);
      if (targetMin !== null && clearMin !== null) {
        const diff = minuteDiffWrap(targetMin, clearMin);
        if (diff >= 0) onTimeCount++;
        else if (diff >= -15) delayedOtpCount++;
        else criticalOtpCount++;
      } else {
        onTimeCount++;
      }
    });

    const totalEvaluatedOtp = onTimeCount + delayedOtpCount + criticalOtpCount;
    const otpRate = totalEvaluatedOtp > 0 ? Math.round((onTimeCount / totalEvaluatedOtp) * 100) : 100;
    const avgTurnaroundMins =
      tatDurations.length > 0
        ? Math.round(tatDurations.reduce((a, b) => a + b, 0) / tatDurations.length)
        : null;

    // ── 4. Operational Telemetry (Service Tank, Density, Fuel Temp, Command, Teams, Fleet) ──
    const activeTank = tanks.find(t => t.id === serviceTankId) || tanks.find(t => t.status === 'ACTIVE') || tanks[0];
    const serviceTankName = activeTank
      ? activeTank.name.replace(/\s*\((NFF|OFF)\)/i, '').trim().toUpperCase()
      : 'TK 101';
    const serviceTankPct = activeTank && activeTank.capacity > 0
      ? Math.round((activeTank.currentLevel / activeTank.capacity) * 100)
      : 0;

    // Pull latest Jet A-1 Density & Fuel Temperature from QC Sampling Logs -> Bridging Logs -> JIG default
    const sortedSampling = [...(qcSamplingLogs || [])]
      .filter(s => s && (s.observedDensity || s.densityAt15C || s.observedTempC))
      .sort((a, b) => {
        const ta = new Date(a.doneAt || a.createdAt || a.operationalDate || 0).getTime();
        const tb = new Date(b.doneAt || b.createdAt || b.operationalDate || 0).getTime();
        return tb - ta;
      });
    const latestSample = sortedSampling[0];
    const sortedBridging = [...(bridgingLogs || [])]
      .filter(b => b && (b.density || b.temperature))
      .sort((a, b) => new Date(b.endTime || b.startTime || 0).getTime() - new Date(a.endTime || a.startTime || 0).getTime());
    const latestBridging = sortedBridging[0];

    const rawDensity = latestSample?.observedDensity ?? latestSample?.densityAt15C ?? latestBridging?.density ?? 0.801;
    const densityDisplay = rawDensity > 10 ? (rawDensity / 1000).toFixed(3) : Number(rawDensity).toFixed(3);
    const rawTemp = latestSample?.observedTempC ?? latestBridging?.temperature ?? 28;
    const fuelTempDisplay = `${Math.round(Number(rawTemp))}°C`;
    const isLiveFuelQuality = Boolean(latestSample || latestBridging);

    // Shift Command (Shift In-Charge & Supervisors)
    const sa = briefingInfo?.staffAssignments;
    const rawInCharges = sa?.shiftInCharges && sa.shiftInCharges.length > 0
      ? sa.shiftInCharges
      : sa?.shiftInCharge
      ? [sa.shiftInCharge]
      : [];
    const rawSupervisors = sa?.dutySupervisors && sa.dutySupervisors.length > 0
      ? sa.dutySupervisors
      : sa?.dutySupervisor
      ? [sa.dutySupervisor]
      : [];

    const shiftInCharges = rawInCharges.map(resolveStaffName).filter(Boolean);
    const dutySupervisors = rawSupervisors.map(resolveStaffName).filter(Boolean);

    // Domestic Teams (DOM1, DOM2, DOM3)
    const domSource =
      sa?.domesticTeams && sa.domesticTeams.length > 0
        ? sa.domesticTeams
        : domesticAssignments || [];
    const domTeams = ['DOM1', 'DOM2', 'DOM3'].map((code, idx) => {
      const match =
        domSource.find((t: any) => {
          const n = String(t.team_name || t.teamName || t.name || t.id || '').toUpperCase().replace(/\s+/g, '');
          return n === code || n === `TEAM${idx + 1}` || n.endsWith(String(idx + 1));
        }) || domSource[idx];
      return {
        code,
        op1: resolveStaffName(match?.op1 || match?.operator1_id) || '—',
        op2: resolveStaffName(match?.op2 || match?.operator2_id) || '—',
      };
    });

    // Fleet & Daily QC Readiness
    const refuellers = equipment.filter(e => e.type === EquipmentType.REFUELLER);
    const dispensers = equipment.filter(e => e.type === EquipmentType.HYDRANT_DISPENSER);
    const fleetAll = [...refuellers, ...dispensers];
    const fleetWithQc = fleetAll.map(eq => ({
      ...eq,
      qc: getDailyQcStatus ? getDailyQcStatus(eq.id, opDate) : undefined,
    }));

    const rfReady = refuellers.filter(e => e.status === EquipmentStatus.AVAILABLE || e.status === EquipmentStatus.IN_USE || e.status === EquipmentStatus.REFUELLING).length;
    const hdReady = dispensers.filter(e => e.status === EquipmentStatus.AVAILABLE || e.status === EquipmentStatus.IN_USE || e.status === EquipmentStatus.REFUELLING).length;
    const qcPassCount = fleetWithQc.filter(e => e.qc?.isFullyCompleted).length;
    const qcHoldCount = fleetWithQc.filter(e => e.qc?.hasDefectOrHold).length;

    // ── 5. Live Aviation Ticker Items ────────────────────────────────────────
    const tickerItems: TvTickerItem[] = [];

    if (shiftInCharges.length > 0) {
      tickerItems.push({
        id: 'cmd-ic',
        kind: 'command',
        label: `SHIFT IN-CHARGE: ${shiftInCharges.join(', ')}`,
      });
    }
    if (dutySupervisors.length > 0) {
      tickerItems.push({
        id: 'cmd-sup',
        kind: 'command',
        label: `SUPERVISORS: ${dutySupervisors.join(', ')}`,
      });
    }

    // Domestic Squadron Teams in bottom ticker (DOM1 / DOM2 / DOM3)
    const assignedDomTeams = domTeams.filter(t => t.op1 !== '—' || t.op2 !== '—');
    if (assignedDomTeams.length > 0) {
      assignedDomTeams.forEach(t => {
        const members = [t.op1, t.op2].filter(m => m && m !== '—').join(' / ');
        tickerItems.push({
          id: `dom-team-${t.code}`,
          kind: 'command',
          label: `${t.code}: ${members}`,
        });
      });
    }

    // Other operational shift assignments (Stock & Jet Transfer if assigned)
    const stockStaff = resolveStaffName(sa?.stockAssignment?.staffId);
    if (stockStaff) {
      tickerItems.push({
        id: 'cmd-stock',
        kind: 'command',
        label: `STOCK / DIPPING: ${stockStaff}`,
      });
    }
    if (sa?.jetTransfer?.enabled) {
      const jtMembers = [resolveStaffName(sa.jetTransfer.op1), resolveStaffName(sa.jetTransfer.op2)].filter(Boolean);
      if (jtMembers.length > 0) {
        tickerItems.push({
          id: 'cmd-jet',
          kind: 'command',
          label: `JET TRANSFER: ${jtMembers.join(' / ')}`,
        });
      }
    }

    tickerItems.push({
      id: 'next-brief',
      kind: 'info',
      label: `NEXT BRIEFING AT: ${shiftCfg.nextBriefing} MVT`,
    });

    // Active Delay Advisories
    intlFlights
      .filter(f => f.isEtdDelayed || f.displayStatus === 'DELAYED')
      .forEach(f => {
        tickerItems.push({
          id: `dly-${f.id}`,
          kind: 'delay',
          airlineCode: f.airlineCode,
          label: `${f.flightNumber} (${f.destinationCode}) • DEP DELAY • STD ${f.std} → ETD ${f.etd}`,
        });
      });

    // Active Unacknowledged Fuel Requests
    intlFlights
      .filter(f => f.dispatchStatus === 'REQUEST_FUELING' && !f.dispatchAcked)
      .forEach(f => {
        tickerItems.push({
          id: `req-${f.id}`,
          kind: 'fuel_req',
          airlineCode: f.airlineCode,
          label: `FUEL REQUESTED • ${f.flightNumber} (${f.stand}) • ${f.teamLabel}${f.dispatchTime ? ` • ${f.dispatchTime}` : ''}`,
        });
      });

    // High-alert Briefing Bulletins
    (briefingInfo?.info || []).forEach((b, idx) => {
      if (!b?.text) return;
      if (b.isHighAlert || b.type === 'critical' || idx < 2) {
        tickerItems.push({
          id: `brief-${idx}`,
          kind: 'briefing',
          label: b.text.toUpperCase(),
        });
      }
    });

    // Diesel Needs
    (briefingInfo?.dieselNeeds || []).filter(Boolean).forEach((dn, idx) => {
      tickerItems.push({
        id: `diesel-${idx}`,
        kind: 'diesel',
        label: `DIESEL REQ: ${String(dn).toUpperCase()}`,
      });
    });

    return {
      opDate,
      activeShift,
      shiftStart: shiftCfg.start,
      shiftEnd: shiftCfg.end,
      shiftProgressPct,
      shiftRemainingLabel,
      nextBriefingTime: shiftCfg.nextBriefing,
      intlFlights,
      domFlights,
      kpi: {
        todayTotalVol,
        todayIntlVol,
        todayDomVol,
        todayAdhocVol,
        todayRfVol,
        todayHdVol,
        usedRfCount: usedRfUnits.size,
        usedHdCount: usedHdUnits.size,
        yesterdayTotalVol,
        todayCompletedCount: completedTodayLogs.length,
        todayIntlCompleted,
        todayDomCompleted,
        todayAdhocCompleted,
        yesterdayRefuelings,
        activeFuelingCount,
        nextHrArrivals: nextHrArrSet.size,
        nextHrDepartures: nextHrDepSet.size,
        nextHrWindowLabel,
        otpRate,
        onTimeCount,
        delayedOtpCount,
        criticalOtpCount,
        avgTurnaroundMins,
      },
      telemetry: {
        serviceTankName,
        serviceTankPct,
        serviceTankLevel: activeTank?.currentLevel || 0,
        densityDisplay,
        fuelTempDisplay,
        isLiveFuelQuality,
        shiftInCharges,
        dutySupervisors,
        domTeams,
        rfReady,
        rfTotal: refuellers.length,
        hdReady,
        hdTotal: dispensers.length,
        qcPassCount,
        qcTotalCount: fleetAll.length,
        qcHoldCount,
        fleetWithQc,
        tanks,
      },
      tickerItems,
      activeCriticalCount: (alerts || []).filter(a => !a.acknowledged && a.severity === 'critical').length,
    };
  }, [
    epochMs,
    shiftOverride,
    scopeMode,
    tanks,
    equipment,
    briefingInfo,
    flightJobs,
    rawFlightJobs,
    externalFlights,
    domesticFlights,
    alerts,
    staff,
    domesticAssignments,
    selectedBriefingShift,
    selectedBriefingDate,
    serviceTankId,
    flightLogs,
    bridgingLogs,
    delayLogs,
    qcSamplingLogs,
    getDailyQcStatus,
    getDispatchState,
  ]);
}
