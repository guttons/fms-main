/**
 * aiDataEngine.ts — BigQuery Data Query Engine for AI Assistant
 * 
 * Bridges AI intents → BigQuery API calls → structured aggregation results.
 * Provides statistical aggregation with confidence scoring based on sample size.
 */

import { supabaseService } from './supabaseService';
import { FlightLog, BridgingLog } from '../types';
import { ParsedDateRange } from './dateParser';
import {
  computeDistributionStats,
  computeLinearRegressionForecast,
  computeEWMA,
  detectAnomaliesMAD,
  RegressionForecast,
} from './mlAnalytics';
import { compactCode } from './searchEngine';

// ── Types ──────────────────────────────────────────────────────────────────

export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'none';

export interface AggregationResult {
  metric: string;
  value: number;
  unit: string;
  sampleSize: number;
  dateRange: { start: string; end: string; label: string };
  breakdown?: { label: string; value: number }[];
  confidence: ConfidenceLevel;
  confidenceNote: string;
  trendPct?: number;       // Percentage change vs previous period (positive = up)
  trendLabel?: string;     // e.g. "↑ 12% vs previous period"
}

export interface FlightUpliftStats {
  flightNumber: string;
  avgVolume: number;
  medianVolume: number;
  minVolume: number;
  maxVolume: number;
  totalVolume: number;
  stdDeviation: number;
  sampleSize: number;
  confidence: ConfidenceLevel;
  confidenceNote: string;
  recentLogs: { date: string; volume: number; vehicle: string }[];
  aircraftTypes: string[];
  routes: string[];
  operators: string[];
  dateRange: { start: string; end: string; label: string };
  trendPct?: number;
  trendLabel?: string;
  p10?: number;
  p25?: number;
  p75?: number;
  p90?: number;
  iqr?: number;
  cvPct?: number;
  ewmaPrediction?: number;
  regForecast?: RegressionForecast;
  avgRefuelMins?: number;
  avgLpm?: number;
  avgPsi?: number;
  dataSource?: string;
}

export interface DailyConsumptionResult {
  totalVolume: number;
  totalMass: number;
  flightCount: number;
  dailyAvg: number;
  dayCount: number;
  byDay: { date: string; volume: number; count: number }[];
  byCategory: {
    category: 'INT' | 'DOM' | 'SEA' | 'LOCAL';
    label: string;
    volume: number;
    mass: number;
    count: number;
    percentage: number;
  }[];
  topFlights: { flightNumber: string; totalVolume: number; count: number }[];
  topAirlines?: { airline: string; totalVolume: number; count: number }[];
  peakDay?: { date: string; volume: number };
  troughDay?: { date: string; volume: number };
  dataSource?: string;
  confidence: ConfidenceLevel;
  confidenceNote: string;
  dateRange: { start: string; end: string; label: string };
}

export function detectLogCategory(log: FlightLog): 'INT' | 'DOM' | 'SEA' | 'LOCAL' {
  const cat = String(
    (log as any).category ||
    (log as any).flightCategory ||
    (log as any).flight_category ||
    ''
  ).toUpperCase().trim();

  if (cat === 'INT' || cat === 'INTERNATIONAL') return 'INT';
  if (cat === 'DOM' || cat === 'DOMESTIC') return 'DOM';
  if (cat === 'SEA' || cat === 'SEAPLANE') return 'SEA';
  if (cat === 'LOCAL' || cat === 'MARINE' || cat === 'GROUND') return 'LOCAL';

  const logType = String((log as any).logType || (log as any).log_type || '').toUpperCase();
  if (logType === 'SEAPLANE') return 'SEA';
  if (logType === 'MARINE') return 'LOCAL';

  const fn = String(log.flightNumber || '').toUpperCase().replace(/\s+/g, '');
  if (fn.includes('TMA') || fn.includes('SEAPLANE') || fn.startsWith('8Q')) return 'SEA';
  if (fn.startsWith('Q21') || fn.startsWith('Q22') || fn.startsWith('Q23') || fn.startsWith('Q25') || fn.startsWith('Q26') || fn.startsWith('Q28')) return 'DOM';
  if (fn.includes('LOCAL') || fn.includes('VESSEL') || fn.includes('BARGE') || fn.includes('GSE') || fn.includes('DEFUEL')) return 'LOCAL';

  return 'INT';
}

export interface BridgingStats {
  totalVolume: number;
  loadCount: number;
  avgVolume: number;
  byVehicle: { vehicleId: string; totalVolume: number; count: number }[];
  byTank: { tankId: string; totalVolume: number; count: number }[];
  confidence: ConfidenceLevel;
  confidenceNote: string;
  dateRange: { start: string; end: string; label: string };
}

export interface AirlineUpliftStats {
  airlineName: string;
  airlineCode: string;
  totalVolume: number;
  totalMass: number;
  flightCount: number;
  distinctFlights: {
    flightNumber: string;
    totalVolume: number;
    avgVolume: number;
    minVolume: number;
    maxVolume: number;
    count: number;
    aircraftTypes: string[];
    routes: string[];
  }[];
  confidence: ConfidenceLevel;
  confidenceNote: string;
  dateRange: { start: string; end: string; label: string };
}

export const AIRLINE_MAP: Record<string, { code: string; name: string; prefix: string }> = {
  'emirates': { code: 'EK', name: 'Emirates', prefix: 'EK' },
  'ek': { code: 'EK', name: 'Emirates', prefix: 'EK' },
  'aeroflot': { code: 'SU', name: 'Aeroflot', prefix: 'SU' },
  'su': { code: 'SU', name: 'Aeroflot', prefix: 'SU' },
  'singapore': { code: 'SQ', name: 'Singapore Airlines', prefix: 'SQ' },
  'singapore airlines': { code: 'SQ', name: 'Singapore Airlines', prefix: 'SQ' },
  'sq': { code: 'SQ', name: 'Singapore Airlines', prefix: 'SQ' },
  'qatar': { code: 'QR', name: 'Qatar Airways', prefix: 'QR' },
  'qatar airways': { code: 'QR', name: 'Qatar Airways', prefix: 'QR' },
  'qr': { code: 'QR', name: 'Qatar Airways', prefix: 'QR' },
  'srilankan': { code: 'UL', name: 'SriLankan Airlines', prefix: 'UL' },
  'sri lankan': { code: 'UL', name: 'SriLankan Airlines', prefix: 'UL' },
  'ul': { code: 'UL', name: 'SriLankan Airlines', prefix: 'UL' },
  'british airways': { code: 'BA', name: 'British Airways', prefix: 'BA' },
  'british': { code: 'BA', name: 'British Airways', prefix: 'BA' },
  'ba': { code: 'BA', name: 'British Airways', prefix: 'BA' },
  'maldivian': { code: 'Q2', name: 'Maldivian (IAS)', prefix: 'Q2' },
  'island aviation': { code: 'Q2', name: 'Maldivian (IAS)', prefix: 'Q2' },
  'ias': { code: 'Q2', name: 'Maldivian (IAS)', prefix: 'Q2' },
  'q2': { code: 'Q2', name: 'Maldivian (IAS)', prefix: 'Q2' },
  'flydubai': { code: 'FZ', name: 'Flydubai', prefix: 'FZ' },
  'fz': { code: 'FZ', name: 'Flydubai', prefix: 'FZ' },
  'etihad': { code: 'EY', name: 'Etihad Airways', prefix: 'EY' },
  'ey': { code: 'EY', name: 'Etihad Airways', prefix: 'EY' },
  'indigo': { code: '6E', name: 'IndiGo', prefix: '6E' },
  '6e': { code: '6E', name: 'IndiGo', prefix: '6E' },
  'turkish': { code: 'TK', name: 'Turkish Airlines', prefix: 'TK' },
  'tk': { code: 'TK', name: 'Turkish Airlines', prefix: 'TK' },
  'malaysia': { code: 'MH', name: 'Malaysia Airlines', prefix: 'MH' },
  'mh': { code: 'MH', name: 'Malaysia Airlines', prefix: 'MH' },
  'airasia': { code: 'AK', name: 'AirAsia', prefix: 'AK' },
  'ak': { code: 'AK', name: 'AirAsia', prefix: 'AK' },
  'gulf air': { code: 'GF', name: 'Gulf Air', prefix: 'GF' },
  'gf': { code: 'GF', name: 'Gulf Air', prefix: 'GF' },
  'oman air': { code: 'WY', name: 'Oman Air', prefix: 'WY' },
  'wy': { code: 'WY', name: 'Oman Air', prefix: 'WY' },
  'edelweiss': { code: 'WK', name: 'Edelweiss Air', prefix: 'WK' },
  'wk': { code: 'WK', name: 'Edelweiss Air', prefix: 'WK' },
  'condor': { code: 'DE', name: 'Condor', prefix: 'DE' },
  'de': { code: 'DE', name: 'Condor', prefix: 'DE' },
  'neos': { code: 'NO', name: 'Neos', prefix: 'NO' },
  'no': { code: 'NO', name: 'Neos', prefix: 'NO' },
  'air france': { code: 'AF', name: 'Air France', prefix: 'AF' },
  'af': { code: 'AF', name: 'Air France', prefix: 'AF' },
  'air india': { code: 'AI', name: 'Air India', prefix: 'AI' },
  'ai': { code: 'AI', name: 'Air India', prefix: 'AI' },
};

export const AIRLINE_FLIGHTS_REGISTRY: Record<string, { flightNumber: string; aircraft: string; route: string; defaultAvgLiters: number }[]> = {
  'SU': [
    { flightNumber: 'SU321', aircraft: 'Boeing 777-300ER / Airbus A350-900', route: 'MLE ➔ SVO (Moscow Sheremetyevo)', defaultAvgLiters: 44500 },
    { flightNumber: 'SU320', aircraft: 'Airbus A350-900 / Boeing 777-300ER', route: 'SVO ➔ MLE (Moscow Sheremetyevo)', defaultAvgLiters: 43800 },
    { flightNumber: 'SU322', aircraft: 'Boeing 777-300ER', route: 'MLE ➔ SVO (Moscow Sheremetyevo)', defaultAvgLiters: 44200 },
    { flightNumber: 'SU323', aircraft: 'Boeing 777-300ER', route: 'SVO ➔ MLE (Moscow Sheremetyevo)', defaultAvgLiters: 44000 },
    { flightNumber: 'SU324', aircraft: 'Airbus A350-900', route: 'MLE ➔ SVO (Moscow Sheremetyevo)', defaultAvgLiters: 43900 },
    { flightNumber: 'SU325', aircraft: 'Airbus A350-900', route: 'SVO ➔ MLE (Moscow Sheremetyevo)', defaultAvgLiters: 43700 },
    { flightNumber: 'SU520', aircraft: 'Boeing 777-300ER', route: 'MLE ➔ LED (St. Petersburg)', defaultAvgLiters: 45200 },
    { flightNumber: 'SU521', aircraft: 'Boeing 777-300ER', route: 'LED ➔ MLE (St. Petersburg)', defaultAvgLiters: 44800 },
  ],
  'EK': [
    { flightNumber: 'EK650', aircraft: 'Boeing 777-300ER', route: 'MLE ➔ DXB (Dubai Intl)', defaultAvgLiters: 38200 },
    { flightNumber: 'EK651', aircraft: 'Boeing 777-300ER', route: 'DXB ➔ MLE (Dubai Intl)', defaultAvgLiters: 37800 },
    { flightNumber: 'EK652', aircraft: 'Boeing 777-300ER / Airbus A380', route: 'MLE ➔ DXB (Dubai Intl)', defaultAvgLiters: 38900 },
    { flightNumber: 'EK653', aircraft: 'Boeing 777-300ER', route: 'DXB ➔ MLE (Dubai Intl)', defaultAvgLiters: 38100 },
    { flightNumber: 'EK658', aircraft: 'Boeing 777-300ER', route: 'MLE ➔ CMB ➔ DXB', defaultAvgLiters: 24500 },
    { flightNumber: 'EK659', aircraft: 'Boeing 777-300ER', route: 'DXB ➔ CMB ➔ MLE', defaultAvgLiters: 24200 },
  ],
  'SQ': [
    { flightNumber: 'SQ437', aircraft: 'Airbus A350-900', route: 'MLE ➔ SIN (Singapore Changi)', defaultAvgLiters: 32500 },
    { flightNumber: 'SQ438', aircraft: 'Airbus A350-900', route: 'SIN ➔ MLE (Singapore Changi)', defaultAvgLiters: 32200 },
    { flightNumber: 'SQ451', aircraft: 'Airbus A350-900', route: 'MLE ➔ SIN (Singapore Changi)', defaultAvgLiters: 32800 },
    { flightNumber: 'SQ452', aircraft: 'Airbus A350-900', route: 'SIN ➔ MLE (Singapore Changi)', defaultAvgLiters: 32400 },
  ],
  'QR': [
    { flightNumber: 'QR670', aircraft: 'Boeing 777-300ER', route: 'DOH ➔ MLE (Doha Hamad)', defaultAvgLiters: 34100 },
    { flightNumber: 'QR671', aircraft: 'Boeing 777-300ER', route: 'MLE ➔ DOH (Doha Hamad)', defaultAvgLiters: 34600 },
    { flightNumber: 'QR674', aircraft: 'Airbus A350-900', route: 'DOH ➔ MLE (Doha Hamad)', defaultAvgLiters: 34200 },
    { flightNumber: 'QR675', aircraft: 'Airbus A350-900', route: 'MLE ➔ DOH (Doha Hamad)', defaultAvgLiters: 34500 },
    { flightNumber: 'QR676', aircraft: 'Airbus A350-1000', route: 'DOH ➔ MLE (Doha Hamad)', defaultAvgLiters: 35100 },
    { flightNumber: 'QR677', aircraft: 'Airbus A350-1000', route: 'MLE ➔ DOH (Doha Hamad)', defaultAvgLiters: 35400 },
  ],
  'UL': [
    { flightNumber: 'UL101', aircraft: 'Airbus A320neo / A330-300', route: 'CMB ➔ MLE (Colombo)', defaultAvgLiters: 14100 },
    { flightNumber: 'UL102', aircraft: 'Airbus A320neo / A330-300', route: 'MLE ➔ CMB (Colombo)', defaultAvgLiters: 14500 },
    { flightNumber: 'UL103', aircraft: 'Airbus A330-300', route: 'CMB ➔ MLE (Colombo)', defaultAvgLiters: 16200 },
    { flightNumber: 'UL104', aircraft: 'Airbus A330-300', route: 'MLE ➔ CMB (Colombo)', defaultAvgLiters: 16800 },
  ],
  'BA': [
    { flightNumber: 'BA060', aircraft: 'Boeing 777-200ER / 787-9', route: 'LHR ➔ MLE (London Heathrow)', defaultAvgLiters: 51200 },
    { flightNumber: 'BA061', aircraft: 'Boeing 777-200ER / 787-9', route: 'MLE ➔ LHR (London Heathrow)', defaultAvgLiters: 52000 },
  ],
  'Q2': [
    { flightNumber: 'Q2100', aircraft: 'ATR 72-600 / Dash 8-300', route: 'MLE ➔ GAN (Gan Intl)', defaultAvgLiters: 3200 },
    { flightNumber: 'Q2102', aircraft: 'ATR 72-600', route: 'MLE ➔ DRV (Dharavandhoo)', defaultAvgLiters: 1800 },
    { flightNumber: 'Q2700', aircraft: 'Airbus A321-200', route: 'MLE ➔ MAA (Chennai)', defaultAvgLiters: 12500 },
    { flightNumber: 'Q2702', aircraft: 'Airbus A320-200', route: 'MLE ➔ TRV (Trivandrum)', defaultAvgLiters: 11800 },
    { flightNumber: 'Q2706', aircraft: 'Airbus A320-200', route: 'MLE ➔ BKK (Bangkok)', defaultAvgLiters: 24500 },
  ],
  'FZ': [
    { flightNumber: 'FZ1569', aircraft: 'Boeing 737 MAX 8', route: 'DXB ➔ MLE (Dubai)', defaultAvgLiters: 21500 },
    { flightNumber: 'FZ1570', aircraft: 'Boeing 737 MAX 8', route: 'MLE ➔ DXB (Dubai)', defaultAvgLiters: 21800 },
  ],
  'EY': [
    { flightNumber: 'EY278', aircraft: 'Boeing 787-9 Dreamliner', route: 'AUH ➔ MLE (Abu Dhabi)', defaultAvgLiters: 31200 },
    { flightNumber: 'EY279', aircraft: 'Boeing 787-9 Dreamliner', route: 'MLE ➔ AUH (Abu Dhabi)', defaultAvgLiters: 31600 },
  ],
  '6E': [
    { flightNumber: '6E1127', aircraft: 'Airbus A320neo', route: 'BOM ➔ MLE (Mumbai)', defaultAvgLiters: 13800 },
    { flightNumber: '6E1128', aircraft: 'Airbus A320neo', route: 'MLE ➔ BOM (Mumbai)', defaultAvgLiters: 14200 },
    { flightNumber: '6E1131', aircraft: 'Airbus A321neo', route: 'DEL ➔ MLE (Delhi)', defaultAvgLiters: 17500 },
    { flightNumber: '6E1132', aircraft: 'Airbus A321neo', route: 'MLE ➔ DEL (Delhi)', defaultAvgLiters: 17900 },
  ],
  'TK': [
    { flightNumber: 'TK730', aircraft: 'Airbus A330-300 / A350-900', route: 'IST ➔ MLE (Istanbul)', defaultAvgLiters: 48500 },
    { flightNumber: 'TK731', aircraft: 'Airbus A330-300 / A350-900', route: 'MLE ➔ IST (Istanbul)', defaultAvgLiters: 49200 },
  ]
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function getConfidence(sampleSize: number): { level: ConfidenceLevel; note: string } {
  if (sampleSize >= 20) return { level: 'high', note: `High confidence (${sampleSize} records)` };
  if (sampleSize >= 5) return { level: 'medium', note: `Medium confidence (${sampleSize} records — limited dataset)` };
  if (sampleSize >= 1) return { level: 'low', note: `Low confidence (${sampleSize} records — very limited data, interpret with caution)` };
  return { level: 'none', note: 'No matching records found in the specified date range.' };
}

function computeMedian(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function computeStdDev(values: number[], mean: number): number {
  if (values.length <= 1) return 0;
  const squaredDiffs = values.map(v => Math.pow(v - mean, 2));
  const avgSquaredDiff = squaredDiffs.reduce((a, b) => a + b, 0) / (values.length - 1);
  return Math.round(Math.sqrt(avgSquaredDiff));
}

function getLogVolume(log: FlightLog): number {
  if (log.volume && log.volume > 0) return log.volume;
  if (log.meterOpen !== undefined && log.meterClose !== undefined && log.meterClose > log.meterOpen) {
    return log.meterClose - log.meterOpen;
  }
  return 0;
}

function getLogDate(log: FlightLog): string {
  if (log.operationalDate) return log.operationalDate;
  if (log.timestampClearance) return log.timestampClearance.split('T')[0];
  if (log.timestampStart) return log.timestampStart.split('T')[0];
  if (log.created_at) return log.created_at.split('T')[0];
  return '';
}

/**
 * Compute previous period date range for trend comparison.
 * e.g. if range is Jul 1-15 (15 days), previous period is Jun 16-30.
 */
function getPreviousPeriod(range: ParsedDateRange): { startDate: string; endDate: string } {
  const start = new Date(range.startDate);
  const end = new Date(range.endDate);
  const durationMs = end.getTime() - start.getTime() + 86400000; // inclusive
  const prevEnd = new Date(start.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getTime() - durationMs + 86400000);
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  return { startDate: fmt(prevStart), endDate: fmt(prevEnd) };
}

// ── Data Engine ─────────────────────────────────────────────────────────────

export interface ForecastBaselineSnapshot {
  jetDailyAvg30d: number;
  jetDailyAvg7d: number;
  jetStdDev30d: number;
  dieselDailyAvg30d: number;
  petrolDailyAvg30d: number;
  flightAverages180d: Record<string, number>;
  channelDailyAvg30d: Record<string, number>;
  dowFactors: number[];
}

let cachedBaseline: { data: ForecastBaselineSnapshot; expiresAt: number } | null = null;
let jetRecordsRouteUnavailableUntil = 0;

function jetRecordToFlightLog(r: any, idx: number): FlightLog {
  const cat = String(r.category || 'International');
  const isDom = cat === 'Domestic' || cat === 'Ad-hoc Dom';
  const isSea = cat === 'Seaplane';
  return {
    id: `bq-rec-${r.txDate}-${r.flightNumber}-${idx}`,
    flightNumber: String(r.flightNumber || 'N/A'),
    aircraftReg: '',
    aircraftType: String(r.aircraftType || ''),
    stand: String(r.stand || '-'),
    operatorId: '',
    vehicleId: String(r.equipmentId || ''),
    status: 'COMPLETED',
    operationalDate: String(r.txDate || ''),
    logType: isSea ? 'SEAPLANE' : cat === 'Local Sales' ? 'MARINE' : 'FLIGHT',
    volume: Number(r.volume || 0),
    panelCheck: true,
    walkAroundCheck: true,
    appearanceCheck: true,
    waterCheck: true,
    airline: String(r.airline || ''),
    co: String(r.airline || ''),
    isDomestic: isDom,
    intDom: isSea ? 'SEA' : isDom ? 'DOM' : 'INT',
    pitNumber: String(r.pitNumber || ''),
    psi: Number(r.psi || 0),
    lpm: Number(r.lpm || 0),
    timestampStart: r.arrivedTime && r.txDate ? `${r.txDate}T${r.arrivedTime}:00Z` : undefined,
    ...(r.refuelingMins ? { _refuelingMins: Number(r.refuelingMins) } : {}),
  } as FlightLog;
}

export const aiDataEngine = {

  /**
   * Cached 5-min fetch of /analytics/forecast-baseline (already deployed on Cloud Run)
   */
  async getForecastBaseline(): Promise<ForecastBaselineSnapshot | null> {
    if (cachedBaseline && Date.now() < cachedBaseline.expiresAt) {
      return cachedBaseline.data;
    }
    try {
      const headers = await supabaseService._bqAuthHeaders();
      const base = supabaseService._bqBase();
      const res = await fetch(`${base}/analytics/forecast-baseline?days=90`, { headers });
      if (!res.ok) return null;
      const d = await res.json();
      const snap: ForecastBaselineSnapshot = {
        jetDailyAvg30d: Number(d?.jetA1?.avg30d || d?.jetA1?.dailyAverage || 0),
        jetDailyAvg7d: Number(d?.jetA1?.avg7d || 0),
        jetStdDev30d: Number(d?.jetA1?.stdDev30d || 0),
        dieselDailyAvg30d: Number(d?.diesel?.dailyAverage || 0),
        petrolDailyAvg30d: Number(d?.petrol?.dailyAverage || 0),
        flightAverages180d: d?.flightAverages180d || {},
        channelDailyAvg30d: d?.channelDailyAvg30d || {},
        dowFactors: Array.isArray(d?.jetA1?.dowFactors) ? d.jetA1.dowFactors : [],
      };
      cachedBaseline = { data: snap, expiresAt: Date.now() + 5 * 60 * 1000 };
      return snap;
    } catch {
      return null;
    }
  },

  /**
   * High-capacity flight log loader: uses /analytics/jet-sales/records (up to 45k rows!)
   * and falls back to /operations-log + live in-memory context logs.
   */
  async _fetchHighCapacityRecords(dateRange: ParsedDateRange, liveLogs: FlightLog[] = []): Promise<{ logs: FlightLog[]; source: string }> {
    let logs: FlightLog[] = [];
    let source = 'Live Context';

    if (Date.now() >= jetRecordsRouteUnavailableUntil) {
      try {
        const headers = await supabaseService._bqAuthHeaders();
        const base = supabaseService._bqBase();
        const url = `${base}/analytics/jet-sales/records?startDate=${encodeURIComponent(dateRange.startDate)}&endDate=${encodeURIComponent(dateRange.endDate)}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 14000);
        const res = await fetch(url, { headers, signal: controller.signal });
        clearTimeout(timer);
        if (res.status === 404 || res.status === 501) {
          jetRecordsRouteUnavailableUntil = Date.now() + 15 * 60 * 1000;
        } else if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json?.records) && json.records.length > 0) {
            logs = json.records.map((r: any, idx: number) => jetRecordToFlightLog(r, idx));
            source = `BigQuery Full Dataset (${logs.length.toLocaleString()} records)`;
          }
        }
      } catch {
        // Fall through to /operations-log
      }
    }

    if (logs.length === 0) {
      try {
        const result = await supabaseService.getFlightLogs({
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          limit: 500,
        });
        if (result.logs && result.logs.length > 0) {
          logs = result.logs;
          source = `BigQuery Archive (${logs.length} records)`;
        }
      } catch {
        // Fall through to liveLogs
      }
    }

    // Merge live in-memory logs for today's un-synced entries
    if (liveLogs.length > 0) {
      const seenKeys = new Set<string>();
      logs.forEach(l => {
        if (l.deliveryNumber) seenKeys.add(compactCode(l.deliveryNumber));
        seenKeys.add(`${getLogDate(l)}_${compactCode(l.flightNumber)}_${Math.round(getLogVolume(l))}`);
      });
      for (const ll of liveLogs) {
        const d = getLogDate(ll);
        if (d && (d < dateRange.startDate || d > dateRange.endDate)) continue;
        const delKey = ll.deliveryNumber ? compactCode(ll.deliveryNumber) : '';
        const compositeKey = `${d}_${compactCode(ll.flightNumber)}_${Math.round(getLogVolume(ll))}`;
        if ((delKey && seenKeys.has(delKey)) || seenKeys.has(compositeKey)) continue;
        logs.push(ll);
      }
    }

    return { logs: logs.filter(l => getLogVolume(l) > 0), source };
  },

  /**
   * Fetch flight logs from BigQuery with date range and optional filters.
   */
  async queryFlightLogs(dateRange: ParsedDateRange, filters?: {
    flightNumber?: string;
    vehicleId?: string;
    operatorId?: string;
    logType?: string;
    airlinePrefix?: string;
    airlineName?: string;
    liveLogs?: FlightLog[];
  }): Promise<FlightLog[]> {
    try {
      const { logs: rawLogs } = await this._fetchHighCapacityRecords(dateRange, filters?.liveLogs || []);
      let logs = rawLogs;

      if (dateRange.startDate && dateRange.endDate && logs.length > 0) {
        logs = logs.filter(l => {
          const logDate = getLogDate(l);
          if (!logDate) return true;
          return logDate >= dateRange.startDate && logDate <= dateRange.endDate;
        });
      }

      if (filters?.flightNumber) {
        const code = compactCode(filters.flightNumber);
        logs = logs.filter(l => {
          const logCode = compactCode(l.flightNumber);
          return logCode === code || logCode.includes(code);
        });
      }

      if (filters?.airlinePrefix || filters?.airlineName) {
        const prefix = (filters.airlinePrefix || '').toUpperCase().trim();
        const name = (filters.airlineName || '').toLowerCase().trim();
        logs = logs.filter(l => {
          const fn = l.flightNumber ? l.flightNumber.toUpperCase().replace(/\s+/g, '') : '';
          const al = `${l.airline || ''} ${l.co || ''}`.toLowerCase();
          const matchesPrefix = prefix ? fn.startsWith(prefix) : false;
          const matchesName = name ? al.includes(name) || fn.toLowerCase().includes(name) : false;
          return matchesPrefix || matchesName;
        });
      }

      if (filters?.vehicleId) {
        const vid = compactCode(filters.vehicleId);
        logs = logs.filter(l => compactCode(l.vehicleId) === vid || compactCode(l.vehicleId).includes(vid));
      }

      if (filters?.operatorId) {
        const opId = filters.operatorId.toLowerCase();
        logs = logs.filter(l =>
          (l.operatorId || '').toLowerCase().includes(opId) ||
          (l.operatorName || '').toLowerCase().includes(opId)
        );
      }

      return logs.filter(l => getLogVolume(l) > 0);
    } catch (error) {
      console.warn('[AI Data Engine] queryFlightLogs failed:', error);
      return [];
    }
  },

  /**
   * Lookup exact/partial ticket, aircraft registration, stand, or pit across archive + live logs.
   */
  async queryTicketOrReg(
    params: { ticketNumber?: string | null; aircraftReg?: string | null; stand?: string | null },
    liveLogs: FlightLog[] = []
  ): Promise<{ logs: FlightLog[]; source: string }> {
    const serverRes = await supabaseService.aiAggregate<{ logs: FlightLog[] }>({
      queryType: 'ticket_or_reg_lookup',
      ticketNumber: params.ticketNumber || undefined,
      aircraftReg: params.aircraftReg || undefined,
      stand: params.stand || undefined,
    });
    if (serverRes && Array.isArray(serverRes.logs) && serverRes.logs.length > 0) {
      return { logs: serverRes.logs, source: 'BigQuery Full Archive' };
    }

    const term = (params.ticketNumber || params.aircraftReg || params.stand || '').trim();
    const compactTerm = compactCode(term);
    let remote: FlightLog[] = [];
    if (term) {
      const res = await supabaseService.getFlightLogs({ searchTerm: term, limit: 25 });
      remote = res.logs || [];
    }

    const localMatches = liveLogs.filter(l => {
      if (params.ticketNumber && compactCode(l.deliveryNumber).includes(compactTerm)) return true;
      if (params.aircraftReg && compactCode(l.aircraftReg).includes(compactTerm)) return true;
      if (params.stand && (compactCode(l.stand) === compactTerm || compactCode(l.pitNumber) === compactTerm)) return true;
      return false;
    });

    const seen = new Set<string>();
    const combined: FlightLog[] = [];
    for (const l of [...localMatches, ...remote]) {
      const k = l.id || `${l.deliveryNumber}_${l.flightNumber}`;
      if (seen.has(k)) continue;
      seen.add(k);
      combined.push(l);
    }

    return { logs: combined.slice(0, 25), source: remote.length > 0 ? 'BigQuery Archive + Live' : 'Live Operational Logs' };
  },

  /**
   * Aggregate filling station (LFS/AFS Diesel/Petrol) statistics.
   */
  async aggregateFillingStationStats(dateRange: ParsedDateRange, liveLogs: FlightLog[] = []): Promise<{
    totalVolume: number;
    opsCount: number;
    breakdown: Array<{ station: string; fuelType: string; totalVolume: number; opsCount: number }>;
    source: string;
  }> {
    const serverRes = await supabaseService.aiAggregate<{ breakdown: Array<{ station: string; fuelType: string; totalVolume: number; opsCount: number }> }>({
      queryType: 'filling_station_summary',
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
    });
    if (serverRes && Array.isArray(serverRes.breakdown)) {
      const totalVolume = serverRes.breakdown.reduce((s, r) => s + r.totalVolume, 0);
      const opsCount = serverRes.breakdown.reduce((s, r) => s + r.opsCount, 0);
      return { totalVolume, opsCount, breakdown: serverRes.breakdown, source: 'BigQuery Full Dataset' };
    }

    const res = await supabaseService.getFillingStationLogs({
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      limit: 500,
    });
    const pool = (res.logs && res.logs.length > 0) ? res.logs : liveLogs;
    const map = new Map<string, { station: string; fuelType: string; totalVolume: number; opsCount: number }>();
    for (const l of pool) {
      const d = getLogDate(l);
      if (d && (d < dateRange.startDate || d > dateRange.endDate)) continue;
      const parts = (l.flightNumber || '').split('-');
      const station = (parts[1] || 'LFS').toUpperCase();
      const fuelType = (parts[2] || 'DIESEL').toUpperCase();
      const key = `${station}_${fuelType}`;
      const cur = map.get(key) || { station, fuelType, totalVolume: 0, opsCount: 0 };
      cur.totalVolume += getLogVolume(l);
      cur.opsCount += 1;
      map.set(key, cur);
    }
    const breakdown = Array.from(map.values())
      .map(b => ({ ...b, totalVolume: Math.round(b.totalVolume) }))
      .sort((a, b) => b.totalVolume - a.totalVolume);
    return {
      totalVolume: breakdown.reduce((s, r) => s + r.totalVolume, 0),
      opsCount: breakdown.reduce((s, r) => s + r.opsCount, 0),
      breakdown,
      source: res.logs.length > 0 ? 'BigQuery Archive' : 'Live Station Logs',
    };
  },

  /**
   * Detect statistical volume anomalies across flights using Modified Z-Score (MAD).
   */
  async detectFlightAnomalies(
    dateRange: ParsedDateRange,
    filters?: { flightNumber?: string; airlinePrefix?: string; liveLogs?: FlightLog[] }
  ): Promise<{
    anomalies: Array<{ date: string; flightNumber: string; airline: string; equipmentId: string; volume: number; meanVol: number; zScore: number; severity: 'high' | 'low'; deviationPct: number }>;
    scannedCount: number;
    source: string;
  }> {
    const serverRes = await supabaseService.aiAggregate<{ anomalies: any[] }>({
      queryType: 'anomalies',
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      flightNumber: filters?.flightNumber,
    });
    if (serverRes && Array.isArray(serverRes.anomalies) && serverRes.anomalies.length > 0) {
      return {
        anomalies: serverRes.anomalies.map(a => ({
          ...a,
          severity: Number(a.zScore) >= 0 ? 'high' : 'low',
          deviationPct: a.meanVol > 0 ? Math.round(((a.volume - a.meanVol) / a.meanVol) * 1000) / 10 : 0,
        })),
        scannedCount: serverRes.anomalies.length,
        source: 'BigQuery SQL Z-Score',
      };
    }

    const { logs, source } = await this._fetchHighCapacityRecords(dateRange, filters?.liveLogs || []);
    const byFlight = new Map<string, FlightLog[]>();
    for (const l of logs) {
      const fn = compactCode(l.flightNumber).toUpperCase();
      if (!fn || fn === 'NA' || fn.startsWith('SEAPLANE') || fn.startsWith('VESSEL')) continue;
      if (filters?.flightNumber && fn !== compactCode(filters.flightNumber).toUpperCase()) continue;
      if (filters?.airlinePrefix && !fn.startsWith(filters.airlinePrefix.toUpperCase())) continue;
      if (!byFlight.has(fn)) byFlight.set(fn, []);
      byFlight.get(fn)!.push(l);
    }

    const allAnomalies: Array<{ date: string; flightNumber: string; airline: string; equipmentId: string; volume: number; meanVol: number; zScore: number; severity: 'high' | 'low'; deviationPct: number }> = [];
    byFlight.forEach((fLogs) => {
      if (fLogs.length < 4) return;
      const { median, anomalies } = detectAnomaliesMAD(fLogs, getLogVolume, 2.5);
      anomalies.forEach(a => {
        allAnomalies.push({
          date: getLogDate(a.item),
          flightNumber: a.item.flightNumber,
          airline: a.item.co || a.item.airline || '',
          equipmentId: a.item.vehicleId || '-',
          volume: a.value,
          meanVol: median,
          zScore: a.modifiedZScore,
          severity: a.severity,
          deviationPct: a.deviationPct,
        });
      });
    });

    allAnomalies.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
    return {
      anomalies: allAnomalies.slice(0, 15),
      scannedCount: logs.length,
      source: `${source} + MAD Detector`,
    };
  },

  /**
   * Equipment utilization analytics (both single unit & full fleet ranking).
   */
  async aggregateEquipmentUsage(
    dateRange: ParsedDateRange,
    vehicleId?: string,
    liveLogs: FlightLog[] = []
  ): Promise<{
    equipment: Array<{ equipmentId: string; totalVolume: number; opsCount: number; avgLpm: number; avgPsi: number; avgMins: number }>;
    bridging: Array<{ vehicleId: string; totalVolume: number; count: number }>;
    source: string;
  }> {
    const serverRes = await supabaseService.aiAggregate<{ equipment: any[]; bridging: any[] }>({
      queryType: 'equipment_usage',
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      vehicleId,
    });
    if (serverRes && Array.isArray(serverRes.equipment)) {
      return {
        equipment: serverRes.equipment,
        bridging: serverRes.bridging || [],
        source: 'BigQuery Full Dataset',
      };
    }

    const [{ logs, source }, br] = await Promise.all([
      this._fetchHighCapacityRecords(dateRange, liveLogs),
      this.queryBridgingLogs(dateRange, vehicleId ? { vehicleId } : undefined),
    ]);

    const eqMap = new Map<string, { totalVolume: number; opsCount: number; lpmSum: number; lpmCnt: number; psiSum: number; psiCnt: number }>();
    const targetCompact = vehicleId ? compactCode(vehicleId) : '';
    for (const l of logs) {
      const vid = (l.vehicleId || '').trim().toUpperCase();
      if (!vid || vid === 'N/A' || vid === 'UNKNOWN') continue;
      if (targetCompact && compactCode(vid) !== targetCompact) continue;
      const cur = eqMap.get(vid) || { totalVolume: 0, opsCount: 0, lpmSum: 0, lpmCnt: 0, psiSum: 0, psiCnt: 0 };
      cur.totalVolume += getLogVolume(l);
      cur.opsCount += 1;
      if (l.lpm && l.lpm > 0) { cur.lpmSum += l.lpm; cur.lpmCnt += 1; }
      if (l.psi && l.psi > 0) { cur.psiSum += l.psi; cur.psiCnt += 1; }
      eqMap.set(vid, cur);
    }

    const equipment = Array.from(eqMap.entries())
      .map(([equipmentId, d]) => ({
        equipmentId,
        totalVolume: Math.round(d.totalVolume),
        opsCount: d.opsCount,
        avgLpm: d.lpmCnt > 0 ? Math.round(d.lpmSum / d.lpmCnt) : 0,
        avgPsi: d.psiCnt > 0 ? Math.round(d.psiSum / d.psiCnt) : 0,
        avgMins: 0,
      }))
      .sort((a, b) => b.totalVolume - a.totalVolume)
      .slice(0, 15);

    const brMap = new Map<string, { totalVolume: number; count: number }>();
    br.forEach(b => {
      const vid = b.vehicleId.toUpperCase();
      const cur = brMap.get(vid) || { totalVolume: 0, count: 0 };
      cur.totalVolume += b.volume;
      cur.count += 1;
      brMap.set(vid, cur);
    });
    const bridging = Array.from(brMap.entries()).map(([vid, d]) => ({ vehicleId: vid, totalVolume: Math.round(d.totalVolume), count: d.count }));

    return { equipment, bridging, source };
  },

  /**
   * Compute aggregated statistics for all flight numbers belonging to an airline.
   */
  async aggregateByAirline(airlineTerm: string, dateRange: ParsedDateRange): Promise<AirlineUpliftStats> {
    const term = airlineTerm.toLowerCase().trim();
    const info = AIRLINE_MAP[term] || { code: term.toUpperCase().slice(0, 2), name: airlineTerm, prefix: term.toUpperCase().slice(0, 2) };

    const logs = await this.queryFlightLogs(dateRange, { airlinePrefix: info.prefix, airlineName: info.name });
    const { level, note } = getConfidence(logs.length);

    const totalVolume = logs.reduce((acc, l) => acc + getLogVolume(l), 0);

    // Group logs by distinct flight number
    const byFlightMap: Record<string, {
      volumes: number[];
      aircraftTypes: Set<string>;
      routes: Set<string>;
    }> = {};

    logs.forEach(l => {
      const fn = l.flightNumber.toUpperCase().replace(/\s+/g, '');
      if (!byFlightMap[fn]) {
        byFlightMap[fn] = { volumes: [], aircraftTypes: new Set(), routes: new Set() };
      }
      const vol = getLogVolume(l);
      if (vol > 0) byFlightMap[fn].volumes.push(vol);
      if (l.aircraftType) byFlightMap[fn].aircraftTypes.add(l.aircraftType);
      if (l.route || l.destination) byFlightMap[fn].routes.add(l.route || l.destination || '');
    });

    const distinctFlights = Object.entries(byFlightMap)
      .map(([flightNumber, d]) => {
        const sorted = d.volumes.sort((a, b) => a - b);
        const flightTotal = sorted.reduce((a, b) => a + b, 0);
        return {
          flightNumber,
          totalVolume: Math.round(flightTotal),
          avgVolume: sorted.length > 0 ? Math.round(flightTotal / sorted.length) : 0,
          minVolume: sorted.length > 0 ? sorted[0] : 0,
          maxVolume: sorted.length > 0 ? sorted[sorted.length - 1] : 0,
          count: sorted.length,
          aircraftTypes: Array.from(d.aircraftTypes),
          routes: Array.from(d.routes),
        };
      })
      .sort((a, b) => b.totalVolume - a.totalVolume);

    return {
      airlineName: info.name,
      airlineCode: info.code,
      totalVolume: Math.round(totalVolume),
      totalMass: Math.round(totalVolume * 0.80),
      flightCount: logs.length,
      distinctFlights,
      confidence: level,
      confidenceNote: note,
      dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
    };
  },

  /**
   * Fetch bridging logs from BigQuery with date range.
   */
  async queryBridgingLogs(dateRange: ParsedDateRange, filters?: {
    vehicleId?: string;
    tankId?: string;
  }): Promise<BridgingLog[]> {
    try {
      const result = await supabaseService.getBridgingLogs({
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        searchTerm: filters?.vehicleId || filters?.tankId || undefined,
        limit: 500,
      });

      let logs = result.logs;

      if (filters?.vehicleId) {
        const vid = filters.vehicleId.toUpperCase();
        logs = logs.filter(l => l.vehicleId.toUpperCase().includes(vid));
      }
      if (filters?.tankId) {
        const tid = filters.tankId.toUpperCase();
        logs = logs.filter(l => l.sourceTankId.toUpperCase().includes(tid));
      }

      return logs.filter(l => l.volume > 0);
    } catch (error) {
      console.warn('[AI Data Engine] queryBridgingLogs failed:', error);
      return [];
    }
  },

  /**
   * Compute uplift statistics + ML trend regression & EWMA prediction for a specific flight number.
   */
  async aggregateUpliftByFlight(flightNumber: string, dateRange: ParsedDateRange, liveLogs: FlightLog[] = []): Promise<FlightUpliftStats> {
    const logs = await this.queryFlightLogs(dateRange, { flightNumber, liveLogs });
    const chronLogs = [...logs].sort((a, b) => (getLogDate(a) || '').localeCompare(getLogDate(b) || ''));
    const volumes = logs.map(l => getLogVolume(l)).sort((a, b) => a - b);
    const dist = computeDistributionStats(volumes);
    const { level, note } = getConfidence(volumes.length);

    const chronSeries = chronLogs.map((l, idx) => ({ x: idx, y: getLogVolume(l) }));
    const regForecast = chronSeries.length >= 3 ? computeLinearRegressionForecast(chronSeries, 1) : undefined;
    const ewmaPrediction = chronSeries.length >= 2 ? computeEWMA(chronSeries.map(p => p.y), 0.35) : undefined;

    const lpmVals = logs.map(l => Number(l.lpm || 0)).filter(v => v > 0);
    const psiVals = logs.map(l => Number(l.psi || 0)).filter(v => v > 0);
    const refuelVals = logs.map(l => Number((l as any)._refuelingMins || 0)).filter(v => v > 0);
    const avgOf = (arr: number[]) => arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : undefined;

    // Get recent logs for display (last 5)
    const recentLogs = logs
      .sort((a, b) => (getLogDate(b) || '').localeCompare(getLogDate(a) || ''))
      .slice(0, 5)
      .map(l => ({
        date: getLogDate(l),
        volume: getLogVolume(l),
        vehicle: l.vehicleId || 'N/A',
      }));

    const aircraftTypes = Array.from(new Set(logs.map(l => l.aircraftType).filter(Boolean))) as string[];
    const routes = Array.from(new Set(logs.map(l => l.route || l.destination).filter(Boolean))) as string[];
    const operators = Array.from(new Set(logs.map(l => l.operatorName || l.operatorId).filter(Boolean))) as string[];

    let trendPct: number | undefined;
    let trendLabel: string | undefined;
    if (regForecast && volumes.length >= 3) {
      trendLabel = `${regForecast.trend} trend (slope ${regForecast.slope >= 0 ? '+' : ''}${regForecast.slope.toLocaleString()} L/op, R²=${regForecast.rSquared})`;
    }
    if (volumes.length >= 3) {
      try {
        const prevPeriod = getPreviousPeriod(dateRange);
        const prevLogs = await this.queryFlightLogs(
          { startDate: prevPeriod.startDate, endDate: prevPeriod.endDate, label: 'Previous Period' },
          { flightNumber }
        );
        const prevVolumes = prevLogs.map(l => getLogVolume(l));
        if (prevVolumes.length >= 2) {
          const prevAvg = prevVolumes.reduce((a, b) => a + b, 0) / prevVolumes.length;
          if (prevAvg > 0) {
            trendPct = Math.round(((dist.mean - prevAvg) / prevAvg) * 1000) / 10;
            const arrow = trendPct >= 0 ? '↑' : '↓';
            trendLabel = `${arrow} ${Math.abs(trendPct)}% vs previous period (${prevVolumes.length} flights)`;
          }
        }
      } catch {
        // Optional comparison
      }
    }

    return {
      flightNumber: flightNumber.toUpperCase(),
      avgVolume: dist.mean,
      medianVolume: dist.median,
      minVolume: dist.min,
      maxVolume: dist.max,
      totalVolume: dist.sum,
      stdDeviation: dist.stdDev,
      sampleSize: dist.count,
      confidence: level,
      confidenceNote: note,
      recentLogs,
      aircraftTypes,
      routes,
      operators,
      dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
      trendPct,
      trendLabel,
      p10: dist.p10,
      p25: dist.p25,
      p75: dist.p75,
      p90: dist.p90,
      iqr: dist.iqr,
      cvPct: dist.cvPct,
      ewmaPrediction,
      regForecast,
      avgRefuelMins: avgOf(refuelVals),
      avgLpm: avgOf(lpmVals),
      avgPsi: avgOf(psiVals),
      dataSource: logs.length > 0 ? 'BigQuery Full Dataset + ML Regression' : 'No Matching Logs',
    };
  },

  /**
   * Compute daily fuel consumption totals across all operations (exact server agg or 45k-row BigQuery records).
   */
  async aggregateDailyConsumption(dateRange: ParsedDateRange, liveLogs: FlightLog[] = []): Promise<DailyConsumptionResult> {
    // 1. Try exact server-side BigQuery SQL aggregation first
    const serverAgg = await supabaseService.aiAggregate<{
      totalVolume: number;
      flightCount: number;
      activeDays: number;
      categories: Array<{ category: string; volume: number; count: number }>;
      daily: Array<{ date: string; volume: number; count: number }>;
      topFlights: Array<{ flightNumber: string; totalVolume: number; avgVolume: number; count: number }>;
      topAirlines: Array<{ airline: string; totalVolume: number; avgVolume: number; count: number }>;
    }>({
      queryType: 'sales_summary',
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      limit: 10,
    });

    if (serverAgg && serverAgg.flightCount > 0) {
      const totalVolume = serverAgg.totalVolume || 0;
      const dayCount = serverAgg.activeDays || 1;
      const byCategory = (serverAgg.categories || []).map(c => {
        const up = c.category.toUpperCase();
        const catKey: 'INT' | 'DOM' | 'SEA' | 'LOCAL' = up.includes('SEA') ? 'SEA' : up.includes('LOCAL') ? 'LOCAL' : up.includes('DOM') ? 'DOM' : 'INT';
        return {
          category: catKey,
          label: c.category,
          volume: c.volume,
          mass: Math.round(c.volume * 0.8),
          count: c.count,
          percentage: totalVolume > 0 ? Math.round((c.volume / totalVolume) * 1000) / 10 : 0,
        };
      });
      const sortedDaily = [...(serverAgg.daily || [])].sort((a, b) => b.volume - a.volume);
      const { level, note } = getConfidence(serverAgg.flightCount);
      return {
        totalVolume,
        totalMass: Math.round(totalVolume * 0.8),
        flightCount: serverAgg.flightCount,
        dailyAvg: Math.round(totalVolume / dayCount),
        dayCount,
        byDay: serverAgg.daily || [],
        byCategory,
        topFlights: serverAgg.topFlights || [],
        topAirlines: serverAgg.topAirlines || [],
        peakDay: sortedDaily[0] ? { date: sortedDaily[0].date, volume: sortedDaily[0].volume } : undefined,
        troughDay: sortedDaily.length > 1 ? { date: sortedDaily[sortedDaily.length - 1].date, volume: sortedDaily[sortedDaily.length - 1].volume } : undefined,
        dataSource: 'BigQuery Full Dataset (Exact SQL)',
        confidence: level,
        confidenceNote: note,
        dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
      };
    }

    // 2. Fallback: high-capacity /analytics/jet-sales/records (up to 45k rows!) + live logs
    const { logs, source } = await this._fetchHighCapacityRecords(dateRange, liveLogs);
    const { level, note } = getConfidence(logs.length);

    const totalVolume = logs.reduce((acc, l) => acc + getLogVolume(l), 0);

    const byDayMap: Record<string, { volume: number; count: number }> = {};
    logs.forEach(l => {
      const date = getLogDate(l);
      if (!date) return;
      if (!byDayMap[date]) byDayMap[date] = { volume: 0, count: 0 };
      byDayMap[date].volume += getLogVolume(l);
      byDayMap[date].count += 1;
    });

    const byDay = Object.entries(byDayMap)
      .map(([date, data]) => ({ date, volume: Math.round(data.volume), count: data.count }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const dayCount = byDay.length || 1;
    const sortedDaily = [...byDay].sort((a, b) => b.volume - a.volume);

    const byCategoryMap: Record<string, { volume: number; count: number }> = {
      INT: { volume: 0, count: 0 },
      DOM: { volume: 0, count: 0 },
      SEA: { volume: 0, count: 0 },
      LOCAL: { volume: 0, count: 0 }
    };

    logs.forEach(l => {
      const cat = detectLogCategory(l);
      if (!byCategoryMap[cat]) byCategoryMap[cat] = { volume: 0, count: 0 };
      byCategoryMap[cat].volume += getLogVolume(l);
      byCategoryMap[cat].count += 1;
    });

    const categoryLabels: Record<string, string> = {
      INT: 'International (INT)',
      DOM: 'Domestic (DOM)',
      SEA: 'Seaplane (SEA)',
      LOCAL: 'Local Sales & Marine (LOCAL)'
    };

    const totalVolForPct = totalVolume || 1;
    const byCategory = Object.entries(byCategoryMap)
      .filter(([_, data]) => data.count > 0 || data.volume > 0)
      .map(([cat, data]) => ({
        category: cat as any,
        label: categoryLabels[cat] || `${cat} Operations`,
        volume: Math.round(data.volume),
        mass: Math.round(data.volume * 0.80),
        count: data.count,
        percentage: Math.round((data.volume / totalVolForPct) * 1000) / 10
      }))
      .sort((a, b) => b.volume - a.volume);

    const byFlightMap: Record<string, { totalVolume: number; count: number }> = {};
    const byAirlineMap: Record<string, { totalVolume: number; count: number }> = {};
    logs.forEach(l => {
      const fn = l.flightNumber ? l.flightNumber.toUpperCase().replace(/\s+/g, '') : '';
      if (fn && fn !== 'N/A') {
        if (!byFlightMap[fn]) byFlightMap[fn] = { totalVolume: 0, count: 0 };
        byFlightMap[fn].totalVolume += getLogVolume(l);
        byFlightMap[fn].count += 1;
      }
      const al = (l.co || l.airline || '').trim();
      if (al && al !== 'N/A' && al !== 'Unknown') {
        if (!byAirlineMap[al]) byAirlineMap[al] = { totalVolume: 0, count: 0 };
        byAirlineMap[al].totalVolume += getLogVolume(l);
        byAirlineMap[al].count += 1;
      }
    });

    const topFlights = Object.entries(byFlightMap)
      .map(([flightNumber, data]) => ({
        flightNumber,
        totalVolume: Math.round(data.totalVolume),
        count: data.count,
      }))
      .sort((a, b) => b.totalVolume - a.totalVolume)
      .slice(0, 10);

    const topAirlines = Object.entries(byAirlineMap)
      .map(([airline, data]) => ({
        airline,
        totalVolume: Math.round(data.totalVolume),
        count: data.count,
      }))
      .sort((a, b) => b.totalVolume - a.totalVolume)
      .slice(0, 10);

    return {
      totalVolume: Math.round(totalVolume),
      totalMass: Math.round(totalVolume * 0.80),
      flightCount: logs.length,
      dailyAvg: Math.round(totalVolume / dayCount),
      dayCount,
      byDay,
      byCategory,
      topFlights,
      topAirlines,
      peakDay: sortedDaily[0] ? { date: sortedDaily[0].date, volume: sortedDaily[0].volume } : undefined,
      troughDay: sortedDaily.length > 1 ? { date: sortedDaily[sortedDaily.length - 1].date, volume: sortedDaily[sortedDaily.length - 1].volume } : undefined,
      dataSource: source,
      confidence: level,
      confidenceNote: note,
      dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
    };
  },

  /**
   * Compute per-operator performance metrics.
   */
  async aggregateByOperator(dateRange: ParsedDateRange): Promise<AggregationResult & { operators: { name: string; volume: number; count: number }[] }> {
    const logs = await this.queryFlightLogs(dateRange);
    const { level, note } = getConfidence(logs.length);

    const byOpMap: Record<string, { volume: number; count: number }> = {};
    logs.forEach(l => {
      const op = l.operatorName || l.operatorId || 'Unknown';
      if (!byOpMap[op]) byOpMap[op] = { volume: 0, count: 0 };
      byOpMap[op].volume += getLogVolume(l);
      byOpMap[op].count += 1;
    });

    const operators = Object.entries(byOpMap)
      .map(([name, data]) => ({ name, volume: Math.round(data.volume), count: data.count }))
      .sort((a, b) => b.volume - a.volume);

    return {
      metric: 'Operator Performance',
      value: operators.length,
      unit: 'operators',
      sampleSize: logs.length,
      dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
      confidence: level,
      confidenceNote: note,
      operators,
    };
  },

  /**
   * Compute per-equipment usage and volume stats.
   */
  async aggregateByEquipment(vehicleId: string, dateRange: ParsedDateRange): Promise<AggregationResult & { 
    flightLogs: number; bridgingLogs: number; totalFlightVolume: number; totalBridgingVolume: number 
  }> {
    const [flightLogs, bridgingLogs] = await Promise.all([
      this.queryFlightLogs(dateRange, { vehicleId }),
      this.queryBridgingLogs(dateRange, { vehicleId }),
    ]);

    const totalSample = flightLogs.length + bridgingLogs.length;
    const { level, note } = getConfidence(totalSample);
    const totalFlightVolume = Math.round(flightLogs.reduce((acc, l) => acc + getLogVolume(l), 0));
    const totalBridgingVolume = Math.round(bridgingLogs.reduce((acc, l) => acc + l.volume, 0));

    return {
      metric: `Equipment Usage — ${vehicleId.toUpperCase()}`,
      value: totalFlightVolume + totalBridgingVolume,
      unit: 'Liters',
      sampleSize: totalSample,
      dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
      confidence: level,
      confidenceNote: note,
      flightLogs: flightLogs.length,
      bridgingLogs: bridgingLogs.length,
      totalFlightVolume,
      totalBridgingVolume,
    };
  },

  /**
   * Rank flights by total fuel uplifted within a date range.
   */
  async getTopFlightsByVolume(dateRange: ParsedDateRange, limit: number = 10): Promise<{
    flights: { flightNumber: string; totalVolume: number; avgVolume: number; count: number }[];
    totalVolume: number;
    confidence: ConfidenceLevel;
    confidenceNote: string;
    dateRange: { start: string; end: string; label: string };
  }> {
    const logs = await this.queryFlightLogs(dateRange);
    const { level, note } = getConfidence(logs.length);

    const byFlightMap: Record<string, { totalVolume: number; count: number }> = {};
    logs.forEach(l => {
      const fn = l.flightNumber.toUpperCase().replace(/\s+/g, '');
      if (!byFlightMap[fn]) byFlightMap[fn] = { totalVolume: 0, count: 0 };
      byFlightMap[fn].totalVolume += getLogVolume(l);
      byFlightMap[fn].count += 1;
    });

    const flights = Object.entries(byFlightMap)
      .map(([flightNumber, data]) => ({
        flightNumber,
        totalVolume: Math.round(data.totalVolume),
        avgVolume: Math.round(data.totalVolume / data.count),
        count: data.count,
      }))
      .sort((a, b) => b.totalVolume - a.totalVolume)
      .slice(0, limit);

    const totalVolume = Math.round(logs.reduce((acc, l) => acc + getLogVolume(l), 0));

    return {
      flights,
      totalVolume,
      confidence: level,
      confidenceNote: note,
      dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
    };
  },

  /**
   * Compute bridging/loading statistics.
   */
  async aggregateBridgingStats(dateRange: ParsedDateRange, filters?: {
    vehicleId?: string;
    tankId?: string;
  }): Promise<BridgingStats> {
    const logs = await this.queryBridgingLogs(dateRange, filters);
    const { level, note } = getConfidence(logs.length);

    const totalVolume = Math.round(logs.reduce((acc, l) => acc + l.volume, 0));

    // Group by vehicle
    const byVehicleMap: Record<string, { totalVolume: number; count: number }> = {};
    logs.forEach(l => {
      const vid = l.vehicleId.toUpperCase();
      if (!byVehicleMap[vid]) byVehicleMap[vid] = { totalVolume: 0, count: 0 };
      byVehicleMap[vid].totalVolume += l.volume;
      byVehicleMap[vid].count += 1;
    });

    // Group by tank
    const byTankMap: Record<string, { totalVolume: number; count: number }> = {};
    logs.forEach(l => {
      const tid = l.sourceTankId.toUpperCase();
      if (!byTankMap[tid]) byTankMap[tid] = { totalVolume: 0, count: 0 };
      byTankMap[tid].totalVolume += l.volume;
      byTankMap[tid].count += 1;
    });

    return {
      totalVolume,
      loadCount: logs.length,
      avgVolume: logs.length > 0 ? Math.round(totalVolume / logs.length) : 0,
      byVehicle: Object.entries(byVehicleMap)
        .map(([vehicleId, d]) => ({ vehicleId, totalVolume: Math.round(d.totalVolume), count: d.count }))
        .sort((a, b) => b.totalVolume - a.totalVolume),
      byTank: Object.entries(byTankMap)
        .map(([tankId, d]) => ({ tankId, totalVolume: Math.round(d.totalVolume), count: d.count }))
        .sort((a, b) => b.totalVolume - a.totalVolume),
      confidence: level,
      confidenceNote: note,
      dateRange: { start: dateRange.startDate, end: dateRange.endDate, label: dateRange.label },
    };
  },

  /**
   * Period-over-period comparison for a metric.
   */
  async comparePeriods(
    dateRange1: ParsedDateRange,
    dateRange2: ParsedDateRange,
    flightNumber?: string,
  ): Promise<{
    period1: { label: string; totalVolume: number; flightCount: number; avgVolume: number };
    period2: { label: string; totalVolume: number; flightCount: number; avgVolume: number };
    changePct: number;
    changeLabel: string;
    confidence: ConfidenceLevel;
    confidenceNote: string;
  }> {
    const [logs1, logs2] = await Promise.all([
      this.queryFlightLogs(dateRange1, flightNumber ? { flightNumber } : undefined),
      this.queryFlightLogs(dateRange2, flightNumber ? { flightNumber } : undefined),
    ]);

    const vol1 = logs1.reduce((acc, l) => acc + getLogVolume(l), 0);
    const vol2 = logs2.reduce((acc, l) => acc + getLogVolume(l), 0);
    const avg1 = logs1.length > 0 ? Math.round(vol1 / logs1.length) : 0;
    const avg2 = logs2.length > 0 ? Math.round(vol2 / logs2.length) : 0;

    const changePct = vol1 > 0 ? Math.round(((vol2 - vol1) / vol1) * 1000) / 10 : 0;
    const arrow = changePct >= 0 ? '↑' : '↓';
    const changeLabel = `${arrow} ${Math.abs(changePct)}%`;

    const totalSample = logs1.length + logs2.length;
    const { level, note } = getConfidence(totalSample);

    return {
      period1: { label: dateRange1.label, totalVolume: Math.round(vol1), flightCount: logs1.length, avgVolume: avg1 },
      period2: { label: dateRange2.label, totalVolume: Math.round(vol2), flightCount: logs2.length, avgVolume: avg2 },
      changePct,
      changeLabel,
      confidence: level,
      confidenceNote: note,
    };
  },
};
