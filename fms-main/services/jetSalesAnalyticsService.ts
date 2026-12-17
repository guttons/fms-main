import { FlightLog } from '../types';
import { supabaseService } from './supabaseService';
import { serverTimeService } from './serverTimeService';
import {
  EquipmentComparePayload,
  EquipmentDailyRow,
  EquipmentEntityRow,
  JetSalesMetadata,
  JetSalesRecord,
  PatternAircraftRow,
  PatternCustomerRow,
  PatternDailyRow,
  PatternFlightRow,
  PatternVolatilityPayload,
  WeeklySummaryRow,
  YoySpikeRow,
  addDaysIso,
  classifyFlightLogCategory,
  formatIsoUtc,
  isStrictJetA1Log,
  parseIsoUtc,
  shiftYearIso,
} from '../components/fuel-sales/types';

// Track whether the deployed Cloud Run backend exposes /analytics/jet-sales/*
// If a 404 is encountered, avoid spamming 404s for 15 minutes and seamlessly use fallback.
let jetSalesRoutesUnavailableUntil = 0;
const clientCache = new Map<string, { data: any; expiresAt: number }>();

const getClientCached = <T>(key: string): T | null => {
  const hit = clientCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    clientCache.delete(key);
    return null;
  }
  return hit.data as T;
};

const setClientCached = (key: string, data: any, ttlMs: number) => {
  clientCache.set(key, { data, expiresAt: Date.now() + ttlMs });
};

const extractMvtTimeHHMM = (iso?: string): string => {
  if (!iso) return '';
  const str = String(iso).trim();
  if (/^\d{1,2}:\d{2}/.test(str)) {
    const [h, m] = str.split(':');
    return `${h.padStart(2, '0')}:${m.slice(0, 2)}`;
  }
  const d = new Date(str);
  if (isNaN(d.getTime())) return '';
  const parts = serverTimeService.getMaldivesParts(d.getTime());
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
};

export const flightLogToJetRecord = (l: FlightLog): JetSalesRecord => {
  const startMs = l.timestampStart ? new Date(l.timestampStart).getTime() : 0;
  const endMs = l.timestampFinalEnd
    ? new Date(l.timestampFinalEnd).getTime()
    : l.timestampInitialEnd
    ? new Date(l.timestampInitialEnd).getTime()
    : 0;
  const arrMs = l.timestampArrived ? new Date(l.timestampArrived).getTime() : 0;
  const clrMs = l.timestampClearance ? new Date(l.timestampClearance).getTime() : endMs;

  let refuelingMins = startMs && endMs ? Math.round((endMs - startMs) / 60000) : 0;
  if (refuelingMins <= 0 || refuelingMins > 300) refuelingMins = 0;

  let occupiedMins = arrMs && clrMs ? Math.round((clrMs - arrMs) / 60000) : 0;
  if (occupiedMins <= 0 || occupiedMins > 360) occupiedMins = 0;

  const txDate = (l.operationalDate || l.created_at || '').slice(0, 10);

  return {
    txDate,
    airline: (l.co || l.airline || 'Unknown').trim(),
    flightNumber: (l.flightNumber || 'N/A').trim().toUpperCase(),
    aircraftType: (l.aircraftType || 'N/A').trim(),
    volume: Number(l.volume || 0),
    category: classifyFlightLogCategory(l),
    arrivedTime: extractMvtTimeHHMM(l.timestampArrived || l.timestampStart),
    occupiedMins,
    refuelingMins,
    equipmentId: (l.vehicleId || 'Unknown').trim(),
    pitNumber: (l.pitNumber || '').trim(),
    stand: (l.stand || '-').trim(),
    psi: Number(l.psi || 0),
    lpm: Number(l.lpm || 0),
  };
};

async function fetchJetAnalyticsEndpoint<T>(path: string, force = false): Promise<T | null> {
  if (!force && Date.now() < jetSalesRoutesUnavailableUntil) {
    return null;
  }
  try {
    const headers = await supabaseService._bqAuthHeaders();
    const base = supabaseService._bqBase();
    const sep = path.includes('?') ? '&' : '?';
    const url = `${base}${path}${force ? `${sep}force=true` : ''}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    const res = await fetch(url, { headers, cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);
    if (res.status === 404 || res.status === 501) {
      jetSalesRoutesUnavailableUntil = Date.now() + 15 * 60 * 1000;
      return null;
    }
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/**
 * Fallback helper: fetch up to maxPages*500 logs from existing /operations-log
 * and merge with live in-memory flightLogs from OperationalDataContext.
 */
async function fetchLogsFallbackRange(
  startDate: string,
  endDate: string,
  liveLogs: FlightLog[],
  maxPages = 6
): Promise<JetSalesRecord[]> {
  const byKey = new Map<string, JetSalesRecord>();

  const addLog = (l: FlightLog) => {
    if (!isStrictJetA1Log(l)) return;
    const rec = flightLogToJetRecord(l);
    if (!rec.txDate || rec.txDate < startDate || rec.txDate > endDate) return;
    const key = l.id || `${rec.txDate}|${rec.flightNumber}|${rec.volume}|${rec.equipmentId}|${rec.arrivedTime}`;
    byKey.set(key, rec);
  };

  // Fetch paginated logs from deployed BigQuery /operations-log
  try {
    for (let page = 1; page <= maxPages; page++) {
      const res = await supabaseService.getFlightLogs({
        startDate,
        endDate,
        page,
        limit: 500,
      });
      if (!res.logs || res.logs.length === 0) break;
      res.logs.forEach(addLog);
      if (res.logs.length < 500 || byKey.size >= (res.totalCount || 0)) break;
    }
  } catch {
    // gracefully continue with in-memory logs
  }

  // Always merge live in-memory logs so freshly completed ops appear immediately
  (liveLogs || []).forEach(addLog);

  return Array.from(byKey.values()).sort((a, b) =>
    a.txDate !== b.txDate ? a.txDate.localeCompare(b.txDate) : a.arrivedTime.localeCompare(b.arrivedTime)
  );
}

const getSundayWeekStartIso = (isoDate: string): string => {
  const dt = parseIsoUtc(isoDate);
  const dow = dt.getUTCDay(); // 0 = Sunday
  dt.setUTCDate(dt.getUTCDate() - dow);
  return formatIsoUtc(dt);
};

export const jetSalesAnalyticsService = {
  clearCache() {
    clientCache.clear();
    jetSalesRoutesUnavailableUntil = 0;
  },

  async getMetadata(liveLogs: FlightLog[], force = false): Promise<JetSalesMetadata> {
    const cacheKey = 'meta';
    if (!force) {
      const hit = getClientCached<JetSalesMetadata>(cacheKey);
      if (hit) return hit;
    }

    const remote = await fetchJetAnalyticsEndpoint<JetSalesMetadata>('/analytics/jet-sales/metadata', force);
    const airlineSet = new Set<string>(remote?.airlines || []);
    const flightSet = new Set<string>(remote?.flights || []);
    const eqSet = new Set<string>(remote?.equipmentIds || []);

    (liveLogs || []).filter(isStrictJetA1Log).forEach(l => {
      const cat = classifyFlightLogCategory(l);
      const carrier = (l.co || l.airline || '').trim();
      if (carrier && cat !== 'Seaplane' && cat !== 'Local Sales') airlineSet.add(carrier);
      const flt = (l.flightNumber || '').trim().toUpperCase();
      if (flt && flt !== 'N/A' && !flt.startsWith('SEAPLANE')) flightSet.add(flt);
      const eq = (l.vehicleId || '').trim();
      if (eq && !['UNKNOWN', 'N/A', 'SCADA', '-'].includes(eq.toUpperCase())) eqSet.add(eq);
    });

    const result: JetSalesMetadata = {
      airlines: Array.from(airlineSet).sort((a, b) => a.localeCompare(b)),
      flights: Array.from(flightSet).sort((a, b) => a.localeCompare(b)),
      equipmentIds: Array.from(eqSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    };
    setClientCached(cacheKey, result, 5 * 60 * 1000);
    return result;
  },

  async getRecords(
    startDate: string,
    endDate: string,
    liveLogs: FlightLog[],
    force = false
  ): Promise<{ records: JetSalesRecord[]; source: 'bigquery-analytics' | 'fallback' }> {
    const cacheKey = `records_${startDate}_${endDate}`;
    if (!force) {
      const hit = getClientCached<{ records: JetSalesRecord[]; source: 'bigquery-analytics' | 'fallback' }>(cacheKey);
      if (hit) return hit;
    }

    const remote = await fetchJetAnalyticsEndpoint<{ records: JetSalesRecord[] }>(
      `/analytics/jet-sales/records?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`,
      force
    );

    if (remote && Array.isArray(remote.records)) {
      // Merge today's in-memory records if endDate >= today so real-time ops appear immediately
      const todayIso = serverTimeService.getServerDate();
      let merged = remote.records;
      if (endDate >= todayIso && liveLogs.length > 0) {
        const existingKeys = new Set(
          merged.map(r => `${r.txDate}|${r.flightNumber}|${Math.round(r.volume)}|${r.equipmentId}`)
        );
        const extras: JetSalesRecord[] = [];
        for (const l of liveLogs) {
          if (!isStrictJetA1Log(l)) continue;
          const rec = flightLogToJetRecord(l);
          if (rec.txDate >= startDate && rec.txDate <= endDate) {
            const k = `${rec.txDate}|${rec.flightNumber}|${Math.round(rec.volume)}|${rec.equipmentId}`;
            if (!existingKeys.has(k)) {
              existingKeys.add(k);
              extras.push(rec);
            }
          }
        }
        if (extras.length > 0) merged = [...merged, ...extras];
      }
      const out = { records: merged, source: 'bigquery-analytics' as const };
      setClientCached(cacheKey, out, 2 * 60 * 1000);
      return out;
    }

    const fallbackRecords = await fetchLogsFallbackRange(startDate, endDate, liveLogs, 6);
    const out = { records: fallbackRecords, source: 'fallback' as const };
    setClientCached(cacheKey, out, 90 * 1000);
    return out;
  },

  async getWeeklySummary(
    numWeeks: number,
    liveLogs: FlightLog[],
    force = false
  ): Promise<{ rows: WeeklySummaryRow[]; source: 'bigquery-analytics' | 'fallback' }> {
    const cacheKey = `weekly_${numWeeks}`;
    if (!force) {
      const hit = getClientCached<{ rows: WeeklySummaryRow[]; source: 'bigquery-analytics' | 'fallback' }>(cacheKey);
      if (hit) return hit;
    }

    const remote = await fetchJetAnalyticsEndpoint<{ rows: WeeklySummaryRow[] }>(
      `/analytics/jet-sales/weekly-summary?weeks=${numWeeks}`,
      force
    );
    if (remote && Array.isArray(remote.rows)) {
      const out = { rows: remote.rows, source: 'bigquery-analytics' as const };
      setClientCached(cacheKey, out, 3 * 60 * 1000);
      return out;
    }

    // Fallback: compute completed Sunday-to-Saturday weeks from fetched logs
    const todayIso = serverTimeService.getServerDate();
    const currentWeekStart = getSundayWeekStartIso(todayIso);
    const endIso = addDaysIso(currentWeekStart, -1); // Last completed Saturday
    const startIso = addDaysIso(currentWeekStart, -(numWeeks + 1) * 7);

    const records = await fetchLogsFallbackRange(startIso, endIso, liveLogs, 8);
    const aggMap = new Map<
      string,
      {
        weekStart: string;
        date: string;
        category: string;
        customer: string;
        vol: number;
        uniqueFlights: Set<string>;
        details: string[];
      }
    >();

    records.forEach((r, idx) => {
      const weekStart = getSundayWeekStartIso(r.txDate);
      if (weekStart >= currentWeekStart) return;
      const cat = r.category === 'Ad-hoc Int' || r.category === 'Ad-hoc Dom' ? 'Ad-hoc & Extra' : r.category;
      const key = `${weekStart}||${r.txDate}||${cat}||${r.airline}`;
      let entry = aggMap.get(key);
      if (!entry) {
        entry = {
          weekStart,
          date: r.txDate,
          category: cat,
          customer: r.airline,
          vol: 0,
          uniqueFlights: new Set(),
          details: [],
        };
        aggMap.set(key, entry);
      }
      entry.vol += r.volume;
      const fKey = r.flightNumber && r.flightNumber !== 'N/A' ? `${r.txDate}_${r.flightNumber}` : `${r.txDate}_u_${idx}`;
      entry.uniqueFlights.add(fKey);
      entry.details.push(`${r.flightNumber || 'N/A'}::${Math.round(r.volume)}`);
    });

    const rows: WeeklySummaryRow[] = Array.from(aggMap.values())
      .map(e => ({
        weekStart: e.weekStart,
        date: e.date,
        category: e.category,
        customer: e.customer,
        vol: e.vol,
        flights: e.uniqueFlights.size,
        details: e.details.join('||'),
      }))
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || b.date.localeCompare(a.date));

    const out = { rows, source: 'fallback' as const };
    setClientCached(cacheKey, out, 2 * 60 * 1000);
    return out;
  },

  async getYoySpikeData(
    startDate: string,
    endDate: string,
    liveLogs: FlightLog[],
    force = false
  ): Promise<{ rows: YoySpikeRow[]; source: 'bigquery-analytics' | 'fallback' }> {
    const cacheKey = `spike_${startDate}_${endDate}`;
    if (!force) {
      const hit = getClientCached<{ rows: YoySpikeRow[]; source: 'bigquery-analytics' | 'fallback' }>(cacheKey);
      if (hit) return hit;
    }

    const remote = await fetchJetAnalyticsEndpoint<{ rows: YoySpikeRow[] }>(
      `/analytics/jet-sales/yoy-spike?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`,
      force
    );
    if (remote && Array.isArray(remote.rows)) {
      const out = { rows: remote.rows, source: 'bigquery-analytics' as const };
      setClientCached(cacheKey, out, 3 * 60 * 1000);
      return out;
    }

    // Fallback: pull the 4 shifted year ranges in parallel via /operations-log
    const yearRanges = [0, 1, 2, 3].map(i => ({
      s: shiftYearIso(startDate, i),
      e: shiftYearIso(endDate, i),
    }));
    const results = await Promise.all(
      yearRanges.map(r => fetchLogsFallbackRange(r.s, r.e, liveLogs, 4))
    );
    const map = new Map<string, YoySpikeRow>();
    results.flat().forEach(rec => {
      const yr = parseInt(rec.txDate.slice(0, 4), 10);
      const dayKey = rec.txDate.slice(5, 10);
      const key = `${rec.txDate}||${rec.airline}||${rec.category}||${rec.flightNumber}`;
      const existing = map.get(key);
      if (existing) {
        existing.volume += rec.volume;
        existing.refuelings += 1;
      } else {
        map.set(key, {
          txDate: rec.txDate,
          yr,
          dayKey,
          customer: rec.airline,
          category: rec.category,
          flightNumber: rec.flightNumber || 'N/A',
          volume: rec.volume,
          refuelings: 1,
        });
      }
    });

    const out = { rows: Array.from(map.values()), source: 'fallback' as const };
    setClientCached(cacheKey, out, 2 * 60 * 1000);
    return out;
  },

  async getEquipmentCompare(
    startA: string,
    endA: string,
    startB: string,
    endB: string,
    liveLogs: FlightLog[],
    force = false
  ): Promise<{ data: EquipmentComparePayload; source: 'bigquery-analytics' | 'fallback' }> {
    const cacheKey = `eq_${startA}_${endA}_${startB}_${endB}`;
    if (!force) {
      const hit = getClientCached<{ data: EquipmentComparePayload; source: 'bigquery-analytics' | 'fallback' }>(cacheKey);
      if (hit) return hit;
    }

    const remote = await fetchJetAnalyticsEndpoint<EquipmentComparePayload>(
      `/analytics/jet-sales/equipment-compare?startA=${encodeURIComponent(startA)}&endA=${encodeURIComponent(endA)}&startB=${encodeURIComponent(startB)}&endB=${encodeURIComponent(endB)}`,
      force
    );
    if (remote && Array.isArray(remote.daily)) {
      const out = { data: remote, source: 'bigquery-analytics' as const };
      setClientCached(cacheKey, out, 3 * 60 * 1000);
      return out;
    }

    // Fallback aggregation from /operations-log
    const [recsA, recsB] = await Promise.all([
      fetchLogsFallbackRange(startA, endA, liveLogs, 5),
      fetchLogsFallbackRange(startB, endB, liveLogs, 5),
    ]);

    const dailyMap = new Map<string, EquipmentDailyRow>();
    const custMap = new Map<string, EquipmentEntityRow>();
    const flightMap = new Map<string, EquipmentEntityRow>();

    const ingest = (recs: JetSalesRecord[], period: 'A' | 'B') => {
      recs.forEach(r => {
        const eq = (r.equipmentId || '').trim();
        if (!eq || ['UNKNOWN', 'N/A', 'SCADA', '-'].includes(eq.toUpperCase())) return;

        const dKey = `${period}|${eq}|${r.txDate}|${r.category}`;
        const dRow = dailyMap.get(dKey) || {
          period,
          equipmentId: eq,
          txDate: r.txDate,
          category: r.category,
          vol: 0,
          refs: 0,
          occMins: 0,
          refMins: 0,
          flowVol: 0,
        };
        dRow.vol += r.volume;
        dRow.refs += 1;
        dRow.occMins += r.occupiedMins;
        dRow.refMins += r.refuelingMins;
        if (r.refuelingMins > 0) dRow.flowVol += r.volume;
        dailyMap.set(dKey, dRow);

        const cKey = `${period}|${eq}|${r.category}|${r.airline}`;
        const cRow = custMap.get(cKey) || {
          period,
          equipmentId: eq,
          category: r.category,
          name: r.airline,
          vol: 0,
          refs: 0,
        };
        cRow.vol += r.volume;
        cRow.refs += 1;
        custMap.set(cKey, cRow);

        if (r.flightNumber && r.flightNumber !== 'N/A' && r.flightNumber !== '-') {
          const fKey = `${period}|${eq}|${r.category}|${r.flightNumber}`;
          const fRow = flightMap.get(fKey) || {
            period,
            equipmentId: eq,
            category: r.category,
            name: r.flightNumber,
            vol: 0,
            refs: 0,
          };
          fRow.vol += r.volume;
          fRow.refs += 1;
          flightMap.set(fKey, fRow);
        }
      });
    };

    ingest(recsA, 'A');
    ingest(recsB, 'B');

    const out = {
      data: {
        daily: Array.from(dailyMap.values()).sort((a, b) => a.txDate.localeCompare(b.txDate)),
        customers: Array.from(custMap.values()),
        flights: Array.from(flightMap.values()),
      },
      source: 'fallback' as const,
    };
    setClientCached(cacheKey, out, 2 * 60 * 1000);
    return out;
  },

  async getPatternVolatility(
    lookbackDays: number,
    liveLogs: FlightLog[],
    force = false
  ): Promise<{ data: PatternVolatilityPayload; source: 'bigquery-analytics' | 'fallback' }> {
    const cacheKey = `pattern_${lookbackDays}`;
    if (!force) {
      const hit = getClientCached<{ data: PatternVolatilityPayload; source: 'bigquery-analytics' | 'fallback' }>(cacheKey);
      if (hit) return hit;
    }

    const remote = await fetchJetAnalyticsEndpoint<PatternVolatilityPayload>(
      `/analytics/jet-sales/pattern-volatility?lookbackDays=${lookbackDays}`,
      force
    );
    if (remote && Array.isArray(remote.daily)) {
      const out = { data: remote, source: 'bigquery-analytics' as const };
      setClientCached(cacheKey, out, 3 * 60 * 1000);
      return out;
    }

    const todayIso = serverTimeService.getServerDate();
    const endIso = addDaysIso(todayIso, -1);
    const startIso = addDaysIso(todayIso, -lookbackDays);
    const recs = await fetchLogsFallbackRange(startIso, endIso, liveLogs, 8);

    const dailyMap = new Map<string, { vol: number; refs: number; flights: Set<string> }>();
    const custMap = new Map<string, { customer: string; txDate: string; category: string; vol: number; refs: number }>();
    const flightMap = new Map<string, PatternFlightRow>();
    const acMap = new Map<string, number[]>();

    recs.forEach(r => {
      const d = dailyMap.get(r.txDate) || { vol: 0, refs: 0, flights: new Set<string>() };
      d.vol += r.volume;
      d.refs += 1;
      if (r.flightNumber && r.flightNumber !== 'N/A') d.flights.add(r.flightNumber);
      dailyMap.set(r.txDate, d);

      const cust =
        r.category === 'Ad-hoc Int' || r.category === 'Ad-hoc Dom'
          ? 'EXTRA / ADHOC FLIGHTS'
          : r.airline;
      const cKey = `${cust}||${r.txDate}||${r.category}`;
      const c = custMap.get(cKey) || { customer: cust, txDate: r.txDate, category: r.category, vol: 0, refs: 0 };
      c.vol += r.volume;
      c.refs += 1;
      custMap.set(cKey, c);

      if (r.flightNumber && r.flightNumber !== 'N/A' && r.flightNumber !== '-') {
        const fKey = `${cust}||${r.flightNumber}||${r.txDate}||${r.category}||${r.aircraftType}`;
        const f = flightMap.get(fKey) || {
          customer: cust,
          flightNumber: r.flightNumber,
          txDate: r.txDate,
          category: r.category,
          aircraftType: r.aircraftType || 'N/A',
          volume: 0,
          refuelings: 0,
        };
        f.volume += r.volume;
        f.refuelings += 1;
        flightMap.set(fKey, f);
      }

      const acKey = r.aircraftType || 'N/A';
      const arr = acMap.get(acKey) || [];
      arr.push(r.volume);
      acMap.set(acKey, arr);
    });

    const daily: PatternDailyRow[] = Array.from(dailyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([txDate, d]) => ({
        txDate,
        dailyVolume: d.vol,
        flightCount: d.flights.size,
        refuelingCount: d.refs,
        avgUplift: d.refs > 0 ? d.vol / d.refs : 0,
      }));

    const customers: PatternCustomerRow[] = Array.from(custMap.values()).map(c => ({
      customer: c.customer,
      txDate: c.txDate,
      category: c.category,
      dailyVolume: c.vol,
      refuelingCount: c.refs,
      avgUplift: c.refs > 0 ? c.vol / c.refs : 0,
    }));

    const aircraftTypes: PatternAircraftRow[] = Array.from(acMap.entries())
      .map(([aircraftType, vols]) => {
        const totalVolume = vols.reduce((s, v) => s + v, 0);
        const avgUplift = vols.length ? totalVolume / vols.length : 0;
        const variance =
          vols.length > 1
            ? vols.reduce((s, v) => s + Math.pow(v - avgUplift, 2), 0) / (vols.length - 1)
            : 0;
        return {
          aircraftType,
          totalVolume,
          refuelingCount: vols.length,
          avgUplift,
          upliftStd: Math.sqrt(variance),
        };
      })
      .sort((a, b) => b.totalVolume - a.totalVolume);

    const out = {
      data: {
        daily,
        customers,
        flights: Array.from(flightMap.values()),
        aircraftTypes,
      },
      source: 'fallback' as const,
    };
    setClientCached(cacheKey, out, 2 * 60 * 1000);
    return out;
  },
};
