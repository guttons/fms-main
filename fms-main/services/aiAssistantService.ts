/**
 * aiAssistantService.ts — ML-Powered Hybrid Operational Assistant for MACL FMS
 *
 * Architecture:
 *  1. Entity Extraction (`extractEntities`) — flights, airlines, regs, tickets, vehicles, tanks, RC numbers, staff, dual comparison date ranges
 *  2. ML Intent Classification (`classifyQueryML`) — TF-IDF + bigrams + char 3-grams + centroid/k-NN hybrid with softmax calibration across 18 intents + GENERAL
 *  3. Grounded Data Retrieval (`aiDataEngine` + live RBAC-scoped context)
 *  4. Statistical ML Analytics (`mlAnalytics`) — linear regression, EWMA forecasts, P10/P50/P90 quantiles, Modified Z-Score (MAD) anomaly detection, bulk tank runway
 *  5. Optional Server-Side LLM Narrative Synthesis (`POST /ai/ask` when GEMINI_API_KEY or OPENAI_API_KEY is configured on Cloud Run), falling back cleanly to structured deterministic NLG
 */

import {
  UserRole,
  StaffMember,
  Tank,
  FlightJob,
  FlightLog,
  BridgingLog,
  Equipment,
  Alert,
  EquipmentStatus,
  ShipmentData,
  DelayLog,
  QcEquipmentCheck,
  QcSamplingLog,
  InternationalSchedule,
} from '../types';
import { parseDateRange, ParsedDateRange, formatDateLabel } from './dateParser';
import {
  aiDataEngine,
  FlightUpliftStats,
  DailyConsumptionResult,
  AIRLINE_FLIGHTS_REGISTRY,
} from './aiDataEngine';
import { serverTimeService } from './serverTimeService';
import { supabaseService } from './supabaseService';
import {
  extractEntities,
  classifyQueryML,
  MLQueryIntent,
} from './mlIntentClassifier';
import {
  computeStockRunway,
  computeLinearRegressionForecast,
  computeEWMA,
} from './mlAnalytics';
import { compactCode } from './searchEngine';

export interface ChartBarItem {
  label: string;
  value: number;
  displayValue: string;
  pct: number;
  color?: 'primary' | 'success' | 'warning' | 'error';
}

export interface AIResponse {
  answer: string;
  category: 'tank' | 'flight' | 'staff' | 'equipment' | 'finance' | 'general';
  intent?: MLQueryIntent;
  mlConfidence?: number; // 0..100 integer
  dataSource?: string;
  action?: {
    label: string;
    view: string;
    targetId?: string;
    logSearch?: string;
    logTab?: string;
  };
  highlights?: { label: string; value: string }[];
  table?: {
    title?: string;
    columns: string[];
    rows: string[][];
  };
  chartBars?: ChartBarItem[];
  anomalies?: Array<{ label: string; detail: string; severity: 'high' | 'low' }>;
  followUps?: string[];
  dateRangeUsed?: string;
  confidence?: 'high' | 'medium' | 'low' | 'none';
}

export interface AppContextData {
  tanks: Tank[];
  flightJobs: FlightJob[];
  equipment: Equipment[];
  staff: StaffMember[];
  alerts: Alert[];
  financeCustomers?: any[];
  flightLogs?: FlightLog[];
  bridgingLogs?: BridgingLog[];
  fillingStationLogs?: FlightLog[];
  shipments?: ShipmentData[];
  delayLogs?: DelayLog[];
  qcEquipmentChecks?: QcEquipmentCheck[];
  qcSamplingLogs?: QcSamplingLog[];
  briefingInfo?: any;
  internationalSchedules?: InternationalSchedule[];
  serviceTankId?: string;
  userRole?: UserRole;
}

export interface ConversationContext {
  lastIntent?: MLQueryIntent;
  lastFlightNumber?: string;
  lastAirline?: string;
  lastDateRange?: ParsedDateRange;
  lastVehicleId?: string;
  lastStaffId?: string;
  lastTicket?: string;
  lastCategory?: string;
  history?: Array<{ role: 'user' | 'ai'; text: string; intent?: MLQueryIntent }>;
}

// Keep alias export for backwards compatibility
export type QueryIntent = MLQueryIntent;

// Static benchmarks fallback dictionary when BigQuery returns 0 records
const FLIGHT_BENCHMARKS: Record<string, { avgLiters: number; range: string; aircraft: string; route: string; recent: number[] }> = {
  'SU321': { avgLiters: 44500, range: '41,000 L – 48,000 L', aircraft: 'Boeing 777-300ER', route: 'MLE → SVO (Moscow)', recent: [44200, 45100, 43800] },
  'SU320': { avgLiters: 43800, range: '40,500 L – 47,000 L', aircraft: 'Airbus A350-900', route: 'MLE → SVO (Moscow)', recent: [43500, 44100, 43800] },
  'EK650': { avgLiters: 38200, range: '35,000 L – 42,000 L', aircraft: 'Boeing 777-300ER', route: 'MLE → DXB (Dubai)', recent: [38500, 37900, 38200] },
  'EK651': { avgLiters: 37800, range: '34,500 L – 41,500 L', aircraft: 'Boeing 777-300ER', route: 'MLE → DXB (Dubai)', recent: [37500, 38100, 37800] },
  'EK652': { avgLiters: 38900, range: '35,500 L – 43,000 L', aircraft: 'Boeing 777-300ER', route: 'MLE → DXB (Dubai)', recent: [38400, 39200, 38900] },
  'SQ451': { avgLiters: 32800, range: '30,000 L – 36,000 L', aircraft: 'Airbus A350-900', route: 'MLE → SIN (Singapore)', recent: [32500, 33100, 32800] },
  'QR675': { avgLiters: 34500, range: '31,500 L – 38,000 L', aircraft: 'Airbus A350-900', route: 'MLE → DOH (Doha)', recent: [34200, 34800, 34500] },
  'UL102': { avgLiters: 14500, range: '12,500 L – 16,500 L', aircraft: 'Airbus A320neo', route: 'MLE → CMB (Colombo)', recent: [14200, 14800, 14500] },
  'BA061': { avgLiters: 52000, range: '48,000 L – 56,000 L', aircraft: 'Boeing 777-200ER', route: 'MLE → LHR (London)', recent: [51800, 52400, 51900] },
};

const FINANCE_ALLOWED_ROLES = new Set<UserRole>([
  UserRole.ADMIN,
  UserRole.FINANCE,
  UserRole.COMMERCIAL,
  UserRole.EXECUTIVE,
  UserRole.FUEL_MANAGEMENT,
  UserRole.MACL_MANAGEMENT,
]);

function makeBars(
  items: Array<{ label: string; value: number; color?: ChartBarItem['color'] }>,
  unit = 'L'
): ChartBarItem[] {
  const maxVal = Math.max(...items.map(i => i.value), 1);
  return items.map(i => ({
    label: i.label,
    value: i.value,
    displayValue: `${Math.round(i.value).toLocaleString()} ${unit}`,
    pct: Math.max(4, Math.round((i.value / maxVal) * 100)),
    color: i.color || 'primary',
  }));
}

function getPreviousWindow(range: ParsedDateRange): ParsedDateRange {
  const s = new Date(range.startDate);
  const e = new Date(range.endDate);
  const days = Math.max(1, Math.round((e.getTime() - s.getTime()) / 86400000) + 1);
  const prevEnd = new Date(s.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86400000);
  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { startDate: fmt(prevStart), endDate: fmt(prevEnd), label: `Prev ${days}d` };
}

/**
 * Optional server-side LLM polish: only replaces `response.answer` if Cloud Run
 * has GEMINI_API_KEY or OPENAI_API_KEY configured. Always preserves verified cards/tables/charts.
 */
async function maybeEnhanceWithLLM(question: string, response: AIResponse): Promise<AIResponse> {
  if (!response.highlights && !response.table && !response.anomalies) return response;
  if (response.intent === 'GENERAL') return response;
  try {
    const facts = {
      intent: response.intent,
      dateRange: response.dateRangeUsed,
      summary: response.answer.slice(0, 1800),
      highlights: response.highlights,
      table: response.table ? { columns: response.table.columns, rows: response.table.rows.slice(0, 8) } : undefined,
      anomalies: response.anomalies?.slice(0, 5),
    };
    const res = await supabaseService.aiSynthesize({ question, structuredFacts: facts });
    if (res?.llmAvailable && res.answer) {
      return {
        ...response,
        answer: res.answer.replace(/\*/g, ''),
        dataSource: `${response.dataSource || 'FMS Data'} • ${res.provider === 'gemini' ? 'Gemini' : 'OpenAI'} NLG`,
      };
    }
  } catch {
    // Graceful fallback to deterministic NLG
  }
  return response;
}

export const aiAssistantService = {
  /**
   * Backwards-compatible wrapper exposing the ML intent classifier.
   */
  classifyIntent(q: string): MLQueryIntent {
    const entities = extractEntities(q);
    return classifyQueryML(q, entities).intent;
  },

  async processQuery(
    query: string,
    ctx: AppContextData,
    convCtx?: ConversationContext
  ): Promise<{ response: AIResponse; updatedConvCtx: ConversationContext }> {
    const rawQuery = query.trim();
    const q = rawQuery.toLowerCase();
    const todayIso = serverTimeService.getServerDate();

    // 1. Date Range Extraction + Follow-Up Context Carryover
    let parsedDateRange = parseDateRange(rawQuery);
    const isFollowUp = /\b(how about|what about|same period|and then|that flight|compare it|those)\b/i.test(q);
    if (!parsedDateRange && isFollowUp && convCtx?.lastDateRange) {
      parsedDateRange = convCtx.lastDateRange;
    }

    const effectiveDateRange: ParsedDateRange = parsedDateRange || {
      startDate: serverTimeService.getRelativeDate(-30),
      endDate: todayIso,
      label: 'Last 30 Days',
    };

    // 2. Entity Extraction
    const entities = extractEntities(rawQuery, {
      staff: ctx.staff,
      flightJobs: ctx.flightJobs,
      flightLogs: ctx.flightLogs,
      tanks: ctx.tanks,
      equipment: ctx.equipment,
      financeCustomers: ctx.financeCustomers,
      internationalSchedules: ctx.internationalSchedules,
    });

    // Follow-up carryover
    const activeFlight = entities.flightCodes[0] || (isFollowUp ? convCtx?.lastFlightNumber : undefined);
    const activeAirline = entities.airlines[0];
    const activeVehicle = entities.vehicleIds[0] || (isFollowUp ? convCtx?.lastVehicleId : undefined);

    // 3. ML Intent Classification (TF-IDF + Bigrams + Char 3-grams + Centroid/k-NN + Softmax)
    const cls = classifyQueryML(rawQuery, entities);
    const intent = cls.intent;
    const mlConfidence = Math.round(cls.confidence * 100);

    const updatedConvCtx: ConversationContext = {
      ...convCtx,
      lastIntent: intent,
      lastFlightNumber: activeFlight || convCtx?.lastFlightNumber,
      lastAirline: activeAirline?.name || convCtx?.lastAirline,
      lastDateRange: effectiveDateRange,
      lastVehicleId: activeVehicle || convCtx?.lastVehicleId,
      lastTicket: entities.ticketNumber || convCtx?.lastTicket,
      history: [...(convCtx?.history || []).slice(-8), { role: 'user', text: rawQuery, intent }],
    };

    const decorate = (r: AIResponse): AIResponse => ({
      ...r,
      intent,
      mlConfidence: mlConfidence > 0 ? mlConfidence : undefined,
    });

    let response: AIResponse | null = null;

    // Strict RBAC guard for CUSTOMER role
    if (ctx.userRole === UserRole.CUSTOMER) {
      return {
        response: decorate({
          answer: 'For security reasons, operational fleet, staff, and internal tank analytics are restricted to MACL staff accounts. Please use the Customer Portal to view your flight fueling records.',
          category: 'general',
          action: { label: 'Open Customer Portal', view: 'customer-portal' },
          dataSource: 'RBAC Policy',
        }),
        updatedConvCtx,
      };
    }

    // ── 1. TICKET / REGISTRATION / STAND LOOKUP ───────────────────────────
    if (intent === 'TICKET_LOG_LOOKUP' && (entities.ticketNumber || entities.aircraftRegs.length > 0 || entities.standNumber)) {
      const target = entities.ticketNumber || entities.aircraftRegs[0] || entities.standNumber || '';
      const { logs, source } = await aiDataEngine.queryTicketOrReg(
        {
          ticketNumber: entities.ticketNumber,
          aircraftReg: entities.aircraftRegs[0],
          stand: !entities.ticketNumber && !entities.aircraftRegs[0] ? entities.standNumber : null,
        },
        ctx.flightLogs || []
      );

      if (logs.length > 0) {
        const rows = logs.slice(0, 8).map(l => [
          l.operationalDate || '-',
          l.flightNumber || '-',
          l.aircraftReg || '-',
          l.vehicleId || '-',
          `${Math.round(l.volume || 0).toLocaleString()} L`,
          l.deliveryNumber || '-',
        ]);
        const totalVol = logs.reduce((s, l) => s + (l.volume || 0), 0);
        response = {
          answer: `Found ${logs.length} archive record${logs.length === 1 ? '' : 's'} matching "${target}". Total volume across matches: ${Math.round(totalVol).toLocaleString()} Liters.`,
          category: 'flight',
          dataSource: source,
          highlights: [
            { label: 'Query Target', value: target },
            { label: 'Matches Found', value: `${logs.length}` },
            { label: 'Total Volume', value: `${Math.round(totalVol).toLocaleString()} L` },
            { label: 'Latest Date', value: logs[0].operationalDate || 'N/A' },
          ],
          table: {
            title: `Matching Records (${target})`,
            columns: ['Date', 'Flight', 'Reg', 'Equip', 'Volume', 'Ticket'],
            rows,
          },
          action: {
            label: `Open "${target}" in Log History`,
            view: 'history',
            logSearch: target,
            logTab: 'FLIGHT',
          },
          followUps: logs[0].flightNumber ? [`Average uplift for ${logs[0].flightNumber}`, `Any anomalies for ${logs[0].flightNumber}?`] : undefined,
          confidence: 'high',
        };
      } else {
        response = {
          answer: `No operational logs were found matching "${target}" in the archive or live cache. Try opening Log History to run a broader all-column search.`,
          category: 'flight',
          dataSource: source,
          action: { label: `Search "${target}" in Log History`, view: 'history', logSearch: target, logTab: 'FLIGHT' },
          confidence: 'none',
        };
      }
    }

    // ── 2. ANOMALY DETECTION (Modified Z-Score / MAD) ─────────────────────
    else if (intent === 'ANOMALY_DETECTION') {
      const res = await aiDataEngine.detectFlightAnomalies(effectiveDateRange, {
        flightNumber: entities.flightCodes[0],
        airlinePrefix: activeAirline?.prefix,
        liveLogs: ctx.flightLogs,
      });

      if (res.anomalies.length > 0) {
        const highCount = res.anomalies.filter(a => a.severity === 'high').length;
        const lowCount = res.anomalies.length - highCount;
        response = {
          answer: `ML Anomaly Detection scanned ${res.scannedCount.toLocaleString()} records for ${formatDateLabel(effectiveDateRange)} and flagged ${res.anomalies.length} statistically unusual uplift${res.anomalies.length === 1 ? '' : 's'} (${highCount} unusually high, ${lowCount} unusually low) using Modified Z-Score analysis.`,
          category: 'flight',
          dataSource: res.source,
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          highlights: [
            { label: 'Anomalies Flagged', value: `${res.anomalies.length}` },
            { label: 'High Spikes', value: `${highCount}` },
            { label: 'Low Drops', value: `${lowCount}` },
            { label: 'Records Scanned', value: res.scannedCount.toLocaleString() },
          ],
          anomalies: res.anomalies.slice(0, 6).map(a => ({
            label: `${a.flightNumber} • ${a.date} (${a.equipmentId})`,
            detail: `${a.volume.toLocaleString()} L vs typical ${a.meanVol.toLocaleString()} L (${a.deviationPct >= 0 ? '+' : ''}${a.deviationPct}%, z=${a.zScore})`,
            severity: a.severity,
          })),
          action: {
            label: `Inspect ${res.anomalies[0].flightNumber} in Archive`,
            view: 'history',
            logSearch: `${res.anomalies[0].date} ${res.anomalies[0].flightNumber}`,
            logTab: 'FLIGHT',
          },
          followUps: [`Average uplift for ${res.anomalies[0].flightNumber}`, 'Top 10 flights this month'],
          confidence: res.scannedCount >= 20 ? 'high' : 'medium',
        };
      } else {
        response = {
          answer: `Scanned ${res.scannedCount.toLocaleString()} records for ${formatDateLabel(effectiveDateRange)} using Modified Z-Score (MAD) anomaly detection. All flights with sufficient history remained within normal statistical bounds.`,
          category: 'flight',
          dataSource: res.source,
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          confidence: 'medium',
          followUps: ['Compare this week vs last week', 'Top 10 flights last 30 days'],
        };
      }
    }

    // ── 3. STOCK RUNWAY & DEMAND FORECAST ─────────────────────────────────
    else if (intent === 'FORECAST_RUNWAY') {
      const baseline = await aiDataEngine.getForecastBaseline();
      let burnRate = baseline?.jetDailyAvg30d || 0;
      let burnSource = 'BigQuery 30-Day Baseline';
      if (!burnRate || burnRate <= 0) {
        const recent = await aiDataEngine.aggregateDailyConsumption(
          { startDate: serverTimeService.getRelativeDate(-14), endDate: todayIso, label: 'Last 14 Days' },
          ctx.flightLogs
        );
        burnRate = recent.dailyAvg || 550000;
        burnSource = recent.flightCount > 0 ? '14-Day Operational Average' : 'Historical Default Burn Rate';
      }

      const runway = computeStockRunway(ctx.tanks || [], burnRate, undefined, ctx.shipments || [], todayIso);
      const nextShipText = runway.nextShipment
        ? `\n• Next Shipment: ${runway.nextShipment.vessel} (${runway.nextShipment.orderQtyMt.toLocaleString()} MT / ~${runway.nextShipment.estimatedLiters.toLocaleString()} L) arriving ${runway.nextShipment.arrivalDate} (${runway.nextShipment.daysUntilArrival} days) — ${runway.nextShipment.arrivesBeforeDeadStock ? 'SAFE (arrives before dead stock)' : 'RISK (arrives after usable stock hits dead stock!)'}`
        : '\n• Next Shipment: No upcoming confirmed tanker found in active shipment list.';

      response = {
        answer: `Jet A-1 Stock Runway & Demand Projection (${runway.status}):\n` +
          `• Usable Stock Above Dead Stock: ${runway.usableStockLiters.toLocaleString()} L (~${runway.usableDaysCover} days of cover)\n` +
          `• Total On Hand: ${runway.totalOnHandLiters.toLocaleString()} L (${runway.utilizationPct}% of ${runway.totalCapacityLiters.toLocaleString()} L capacity)\n` +
          `• Daily Burn Rate: ${runway.dailyBurnLiters.toLocaleString()} L/day (${burnSource})\n` +
          `• Projected 7-Day Demand: ${(runway.dailyBurnLiters * 7).toLocaleString()} L` +
          (runway.projectedDepletionDate ? `\n• Projected Dead-Stock Date (without replenishment): ${runway.projectedDepletionDate}` : '') +
          nextShipText,
        category: 'tank',
        dataSource: `Live Tanks + ${burnSource}`,
        highlights: [
          { label: 'Usable Runway', value: `${runway.usableDaysCover} Days` },
          { label: 'Daily Burn Rate', value: `${runway.dailyBurnLiters.toLocaleString()} L` },
          { label: 'Usable Stock', value: `${runway.usableStockLiters.toLocaleString()} L` },
          { label: 'Status', value: runway.status },
        ],
        chartBars: makeBars(
          (ctx.tanks || []).map(t => ({
            label: t.name || t.id,
            value: t.currentLevel || 0,
            color: (t.currentLevel || 0) < (t.safeMinLevel || 0) ? 'error' : 'primary',
          })),
          'L'
        ),
        action: { label: 'Open Forecasting & Trends', view: 'forecasting' },
        followUps: ['Show bulk tank levels', 'Total fuel sales last 7 days'],
        confidence: baseline ? 'high' : 'medium',
      };
    }

    // ── 4. PERIOD / FLIGHT COMPARISON ─────────────────────────────────────
    else if (intent === 'PERIOD_COMPARISON') {
      if (entities.flightCodes.length >= 2) {
        const [f1, f2] = entities.flightCodes;
        const [s1, s2] = await Promise.all([
          aiDataEngine.aggregateUpliftByFlight(f1, effectiveDateRange, ctx.flightLogs),
          aiDataEngine.aggregateUpliftByFlight(f2, effectiveDateRange, ctx.flightLogs),
        ]);
        const diff = s1.avgVolume - s2.avgVolume;
        response = {
          answer: `Flight Comparison (${formatDateLabel(effectiveDateRange)}) — ${f1} vs ${f2}:\n` +
            `• ${f1}: Avg ${s1.avgVolume.toLocaleString()} L • Total ${s1.totalVolume.toLocaleString()} L (${s1.sampleSize} ops)\n` +
            `• ${f2}: Avg ${s2.avgVolume.toLocaleString()} L • Total ${s2.totalVolume.toLocaleString()} L (${s2.sampleSize} ops)\n` +
            `• Avg Difference: ${diff >= 0 ? '+' : ''}${diff.toLocaleString()} L per uplift`,
          category: 'flight',
          dataSource: 'BigQuery Full Dataset',
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          highlights: [
            { label: `${f1} Avg`, value: `${s1.avgVolume.toLocaleString()} L` },
            { label: `${f2} Avg`, value: `${s2.avgVolume.toLocaleString()} L` },
            { label: 'Diff (Avg)', value: `${diff >= 0 ? '+' : ''}${diff.toLocaleString()} L` },
            { label: 'Combined Ops', value: `${s1.sampleSize + s2.sampleSize}` },
          ],
          chartBars: makeBars([
            { label: f1, value: s1.totalVolume, color: 'primary' },
            { label: f2, value: s2.totalVolume, color: 'success' },
          ]),
          action: { label: 'Open Log History', view: 'history', logSearch: f1, logTab: 'FLIGHT' },
          confidence: s1.sampleSize + s2.sampleSize >= 10 ? 'high' : 'medium',
        };
      } else {
        const [r1, r2] = entities.dualDateRanges || [getPreviousWindow(effectiveDateRange), effectiveDateRange];
        const targetFlight = entities.flightCodes[0];
        const comp = await aiDataEngine.comparePeriods(r1, r2, targetFlight);
        response = {
          answer: `Period Comparison${targetFlight ? ` — ${targetFlight}` : ' (All Jet A-1 Operations)'}:\n` +
            `• ${r1.label} (${r1.startDate} → ${r1.endDate}): ${comp.period1.totalVolume.toLocaleString()} L across ${comp.period1.flightCount.toLocaleString()} ops (Avg ${comp.period1.avgVolume.toLocaleString()} L)\n` +
            `• ${r2.label} (${r2.startDate} → ${r2.endDate}): ${comp.period2.totalVolume.toLocaleString()} L across ${comp.period2.flightCount.toLocaleString()} ops (Avg ${comp.period2.avgVolume.toLocaleString()} L)\n` +
            `• Net Change: ${comp.changeLabel} (${(comp.period2.totalVolume - comp.period1.totalVolume).toLocaleString()} L delta)`,
          category: 'flight',
          dataSource: 'BigQuery Full Dataset',
          dateRangeUsed: `${r1.label} vs ${r2.label}`,
          highlights: [
            { label: r1.label, value: `${comp.period1.totalVolume.toLocaleString()} L` },
            { label: r2.label, value: `${comp.period2.totalVolume.toLocaleString()} L` },
            { label: 'Net Change', value: comp.changeLabel },
            { label: 'Ops Delta', value: `${comp.period2.flightCount - comp.period1.flightCount >= 0 ? '+' : ''}${comp.period2.flightCount - comp.period1.flightCount}` },
          ],
          chartBars: makeBars([
            { label: r1.label, value: comp.period1.totalVolume, color: 'primary' },
            { label: r2.label, value: comp.period2.totalVolume, color: comp.changePct >= 0 ? 'success' : 'warning' },
          ]),
          action: { label: 'Open Fuel Reports', view: 'depot-reports' },
          followUps: ['Any uplift anomalies this month?', 'Top 10 flights this month'],
          confidence: comp.confidence,
        };
      }
    }

    // ── 5. AIRLINE ANALYTICS ──────────────────────────────────────────────
    else if (intent === 'AIRLINE_ANALYTICS' && activeAirline) {
      const serverAgg = await supabaseService.aiAggregate<{
        totalVolume: number;
        flightCount: number;
        airportSharePct: number;
        distinctFlights: Array<{ flightNumber: string; totalVolume: number; avgVolume: number; minVolume: number; maxVolume: number; count: number; aircraftTypes: string[] }>;
      }>({
        queryType: 'airline_stats',
        startDate: effectiveDateRange.startDate,
        endDate: effectiveDateRange.endDate,
        airline: activeAirline.name,
        airlinePrefix: activeAirline.prefix,
      });

      const stats = serverAgg
        ? {
            totalVolume: serverAgg.totalVolume,
            totalMass: Math.round(serverAgg.totalVolume * 0.8),
            flightCount: serverAgg.flightCount,
            airportSharePct: serverAgg.airportSharePct,
            distinctFlights: serverAgg.distinctFlights.map(f => ({ ...f, routes: [] as string[] })),
            source: 'BigQuery Full Dataset',
          }
        : {
            ...(await aiDataEngine.aggregateByAirline(activeAirline.key, effectiveDateRange)),
            airportSharePct: undefined as number | undefined,
            source: 'BigQuery Archive + Registry',
          };

      const registryMatches = AIRLINE_FLIGHTS_REGISTRY[activeAirline.prefix] || [];
      const tableRows = (stats.distinctFlights.length > 0
        ? stats.distinctFlights.slice(0, 10).map(f => [
            f.flightNumber,
            f.aircraftTypes.join('/') || '-',
            `${f.count}`,
            `${f.avgVolume.toLocaleString()} L`,
            `${f.totalVolume.toLocaleString()} L`,
          ])
        : registryMatches.slice(0, 8).map(r => [
            r.flightNumber,
            r.aircraft,
            '0',
            `${r.defaultAvgLiters.toLocaleString()} L (ref)`,
            '-',
          ]));

      response = {
        answer: `${activeAirline.name} (${activeAirline.code}) Uplift Analytics — ${formatDateLabel(effectiveDateRange)}:\n` +
          (stats.totalVolume > 0
            ? `• Total Fuel Uplifted: ${stats.totalVolume.toLocaleString()} L (~${stats.totalMass.toLocaleString()} KG)\n• Operations Logged: ${stats.flightCount.toLocaleString()} flights across ${stats.distinctFlights.length} flight numbers` + (stats.airportSharePct !== undefined ? `\n• Share of Total Airport Volume: ${stats.airportSharePct}%` : '')
            : `No completed logs found in ${formatDateLabel(effectiveDateRange)}. Showing registered routes for ${activeAirline.name}.`),
        category: 'flight',
        dataSource: stats.source,
        dateRangeUsed: formatDateLabel(effectiveDateRange),
        highlights: [
          { label: 'Carrier', value: activeAirline.name },
          { label: 'Total Volume', value: `${stats.totalVolume.toLocaleString()} L` },
          { label: 'Operations', value: `${stats.flightCount}` },
          { label: stats.airportSharePct !== undefined ? 'Airport Share' : 'Routes', value: stats.airportSharePct !== undefined ? `${stats.airportSharePct}%` : `${tableRows.length}` },
        ],
        table: tableRows.length > 0 ? {
          title: `${activeAirline.name} Flight Breakdown`,
          columns: ['Flight', 'Aircraft', 'Ops', 'Avg Uplift', 'Total'],
          rows: tableRows,
        } : undefined,
        action: {
          label: `View ${activeAirline.name} in Log History`,
          view: 'history',
          logSearch: activeAirline.prefix,
          logTab: 'FLIGHT',
        },
        followUps: stats.distinctFlights[0]
          ? [`Predict next uplift for ${stats.distinctFlights[0].flightNumber}`, `Compare ${activeAirline.name} this month vs last month`]
          : undefined,
        confidence: stats.flightCount >= 10 ? 'high' : stats.flightCount > 0 ? 'medium' : 'low',
      };
    }

    // ── 6. FLIGHT UPLIFT + ML PREDICTION ──────────────────────────────────
    else if (intent === 'FLIGHT_UPLIFT' && activeFlight) {
      const upliftStats: FlightUpliftStats = await aiDataEngine.aggregateUpliftByFlight(activeFlight, effectiveDateRange, ctx.flightLogs);
      const liveFlight = ctx.flightJobs.find(j => compactCode(j.flightNumber) === compactCode(activeFlight));

      if (upliftStats.sampleSize > 0) {
        const forecastLine = upliftStats.regForecast
          ? `\n• ML Next Uplift Forecast (OLS + EWMA): ~${(upliftStats.ewmaPrediction || upliftStats.regForecast.nextPrediction).toLocaleString()} L (80% interval: ${upliftStats.regForecast.intervalLow80.toLocaleString()} – ${upliftStats.regForecast.intervalHigh80.toLocaleString()} L, R²=${upliftStats.regForecast.rSquared})`
          : '';
        const perfLine = upliftStats.avgLpm || upliftStats.avgRefuelMins
          ? `\n• Pump Performance: ${upliftStats.avgLpm ? `${upliftStats.avgLpm} LPM` : '-'}${upliftStats.avgRefuelMins ? ` • Avg ${upliftStats.avgRefuelMins} mins` : ''}`
          : '';

        response = {
          answer: `ML Uplift Analysis — ${activeFlight} (${formatDateLabel(effectiveDateRange)}):\n` +
            `• Sample Size: ${upliftStats.sampleSize} completed operations\n` +
            `• Mean / Median: ${upliftStats.avgVolume.toLocaleString()} L / ${upliftStats.medianVolume.toLocaleString()} L (~${Math.round(upliftStats.avgVolume * 0.8).toLocaleString()} KG)\n` +
            `• Empirical P10–P90 Band: ${(upliftStats.p10 || upliftStats.minVolume).toLocaleString()} L – ${(upliftStats.p90 || upliftStats.maxVolume).toLocaleString()} L (CV: ${upliftStats.cvPct ?? 0}%)\n` +
            (upliftStats.trendLabel ? `• Trend: ${upliftStats.trendLabel}\n` : '') +
            `• Aircraft: ${upliftStats.aircraftTypes.join(', ') || 'Widebody/Narrowbody'}` +
            forecastLine + perfLine +
            (liveFlight ? `\n• Active Today: Stand ${liveFlight.stand} (${liveFlight.status})` : ''),
          category: 'flight',
          dataSource: upliftStats.dataSource || 'BigQuery Full Dataset + ML',
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          highlights: [
            { label: 'Average Uplift', value: `${upliftStats.avgVolume.toLocaleString()} L` },
            { label: 'ML Next Forecast', value: `${(upliftStats.ewmaPrediction || upliftStats.avgVolume).toLocaleString()} L` },
            { label: 'P10–P90 Range', value: `${Math.round((upliftStats.p10 || upliftStats.minVolume) / 1000)}k–${Math.round((upliftStats.p90 || upliftStats.maxVolume) / 1000)}k L` },
            { label: 'Samples', value: `${upliftStats.sampleSize}` },
          ],
          table: upliftStats.recentLogs.length > 0 ? {
            title: `Recent ${activeFlight} Uplifts`,
            columns: ['Date', 'Volume', 'Equipment'],
            rows: upliftStats.recentLogs.map(r => [r.date, `${r.volume.toLocaleString()} L`, r.vehicle]),
          } : undefined,
          action: {
            label: `Open ${activeFlight} in Log History`,
            view: 'history',
            logSearch: activeFlight,
            logTab: 'FLIGHT',
          },
          followUps: [`Any anomalies for ${activeFlight}?`, `Compare ${activeFlight} this month vs last month`],
          confidence: upliftStats.confidence,
        };
      } else {
        const benchmark = FLIGHT_BENCHMARKS[activeFlight] || {
          avgLiters: 35000,
          range: '31,500 L – 38,500 L',
          aircraft: 'Boeing 777 / Airbus A350',
          route: 'MLE International Route',
          recent: [34800, 35200, 35000],
        };
        response = {
          answer: `No completed logs found for ${activeFlight} during ${formatDateLabel(effectiveDateRange)}. Reference benchmark:\n• Typical Avg: ${benchmark.avgLiters.toLocaleString()} L (~${Math.round(benchmark.avgLiters * 0.8).toLocaleString()} KG)\n• Range: ${benchmark.range}\n• Aircraft: ${benchmark.aircraft}` +
            (liveFlight ? `\n• Active Today: Stand ${liveFlight.stand} (${liveFlight.status})` : ''),
          category: 'flight',
          dataSource: 'Benchmark Reference',
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          highlights: [
            { label: 'Flight', value: activeFlight },
            { label: 'Benchmark Avg', value: `${benchmark.avgLiters.toLocaleString()} L` },
            { label: 'Source', value: 'Reference' },
          ],
          action: { label: `Search ${activeFlight} in Archive`, view: 'history', logSearch: activeFlight, logTab: 'FLIGHT' },
          confidence: 'low',
        };
      }
    }

    // ── 7. SALES & CONSUMPTION SUMMARY ────────────────────────────────────
    else if (intent === 'SALES_CONSUMPTION') {
      const consumption: DailyConsumptionResult = await aiDataEngine.aggregateDailyConsumption(effectiveDateRange, ctx.flightLogs);
      const reg = consumption.byDay.length >= 4
        ? computeLinearRegressionForecast(consumption.byDay.map((d, i) => ({ x: i, y: d.volume })), 1)
        : null;
      const ewma = consumption.byDay.length >= 3 ? computeEWMA(consumption.byDay.map(d => d.volume), 0.35) : null;

      response = {
        answer: `Fuel Volume & Uplift Summary — ${formatDateLabel(effectiveDateRange)}:\n` +
          `• Total Fuel Volume: ${consumption.totalVolume.toLocaleString()} Liters (~${consumption.totalMass.toLocaleString()} KG)\n` +
          `• Operations Completed: ${consumption.flightCount.toLocaleString()} across ${consumption.dayCount} active days\n` +
          `• Daily Average: ${consumption.dailyAvg.toLocaleString()} L/day` +
          (consumption.peakDay ? `\n• Peak Day: ${consumption.peakDay.date} (${consumption.peakDay.volume.toLocaleString()} L)` : '') +
          (reg && ewma ? `\n• Daily Demand Trend: ${reg.trend} (EWMA next-day estimate: ${ewma.toLocaleString()} L)` : ''),
        category: 'flight',
        dataSource: consumption.dataSource || 'BigQuery Full Dataset',
        dateRangeUsed: formatDateLabel(effectiveDateRange),
        highlights: [
          { label: 'Total Volume', value: `${consumption.totalVolume.toLocaleString()} L` },
          { label: 'Total Mass', value: `${consumption.totalMass.toLocaleString()} KG` },
          { label: 'Operations', value: `${consumption.flightCount.toLocaleString()}` },
          { label: 'Daily Average', value: `${consumption.dailyAvg.toLocaleString()} L` },
        ],
        chartBars: consumption.byCategory.length > 0
          ? makeBars(consumption.byCategory.map(c => ({ label: `${c.label} (${c.percentage}%)`, value: c.volume })), 'L')
          : undefined,
        table: consumption.topFlights.length > 0 ? {
          title: 'Top 5 Flights by Volume',
          columns: ['Flight', 'Volume', 'Ops'],
          rows: consumption.topFlights.slice(0, 5).map(f => [f.flightNumber, `${f.totalVolume.toLocaleString()} L`, `${f.count}`]),
        } : undefined,
        action: { label: 'Open Fuel Reports', view: 'depot-reports' },
        followUps: ['Compare this month vs last month', 'How many days of Jet A-1 stock left?', 'Any uplift anomalies this month?'],
        confidence: consumption.confidence,
      };
    }

    // ── 8. TOP RANKINGS (flights / airlines / equipment / operators) ──────
    else if (intent === 'TOP_RANKING') {
      const dim = entities.rankingDimension || 'flights';
      if (dim === 'equipment') {
        const eq = await aiDataEngine.aggregateEquipmentUsage(effectiveDateRange, undefined, ctx.flightLogs);
        response = {
          answer: `Top Equipment Units by Fuel Volume (${formatDateLabel(effectiveDateRange)}):`,
          category: 'equipment',
          dataSource: eq.source,
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          chartBars: makeBars(eq.equipment.slice(0, 8).map(e => ({ label: e.equipmentId, value: e.totalVolume })), 'L'),
          table: {
            title: 'Equipment Leaderboard',
            columns: ['Unit', 'Volume', 'Ops', 'Avg LPM'],
            rows: eq.equipment.slice(0, 8).map(e => [e.equipmentId, `${e.totalVolume.toLocaleString()} L`, `${e.opsCount}`, e.avgLpm ? `${e.avgLpm}` : '-']),
          },
          action: { label: 'View Equipment Fleet', view: 'equipment' },
          confidence: eq.equipment.length > 0 ? 'high' : 'none',
        };
      } else if (dim === 'operators') {
        const serverOps = await supabaseService.aiAggregate<{ operators: Array<{ name: string; totalVolume: number; opsCount: number }> }>({
          queryType: 'operator_ranking',
          startDate: effectiveDateRange.startDate,
          endDate: effectiveDateRange.endDate,
          limit: 10,
        });
        const opsList = serverOps?.operators || [];
        if (opsList.length > 0) {
          response = {
            answer: `Top Operators by Refueling Activity (${formatDateLabel(effectiveDateRange)}):`,
            category: 'staff',
            dataSource: 'BigQuery Full Dataset',
            dateRangeUsed: formatDateLabel(effectiveDateRange),
            chartBars: makeBars(opsList.slice(0, 8).map(o => ({ label: o.name, value: o.opsCount })), 'ops'),
            table: {
              title: 'Operator Leaderboard',
              columns: ['Operator', 'Ops', 'Volume'],
              rows: opsList.slice(0, 8).map(o => [o.name, `${o.opsCount}`, `${o.totalVolume.toLocaleString()} L`]),
            },
            action: { label: 'Open Refueling Performance', view: 'performance' },
            confidence: 'high',
          };
        } else {
          const fallback = await aiDataEngine.aggregateByOperator(effectiveDateRange);
          response = {
            answer: `Top Operators (${formatDateLabel(effectiveDateRange)}):`,
            category: 'staff',
            dataSource: 'BigQuery Archive',
            dateRangeUsed: formatDateLabel(effectiveDateRange),
            table: {
              title: 'Operator Leaderboard',
              columns: ['Operator', 'Ops', 'Volume'],
              rows: fallback.operators.slice(0, 8).map(o => [o.name, `${o.count}`, `${o.volume.toLocaleString()} L`]),
            },
            confidence: fallback.confidence,
          };
        }
      } else if (dim === 'airlines') {
        const consumption = await aiDataEngine.aggregateDailyConsumption(effectiveDateRange, ctx.flightLogs);
        const list = consumption.topAirlines || [];
        response = {
          answer: `Top Airlines by Fuel Consumption (${formatDateLabel(effectiveDateRange)}):`,
          category: 'flight',
          dataSource: consumption.dataSource || 'BigQuery Full Dataset',
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          chartBars: makeBars(list.slice(0, 8).map(a => ({ label: a.airline, value: a.totalVolume })), 'L'),
          table: {
            title: 'Airline Leaderboard',
            columns: ['Airline', 'Total Volume', 'Ops'],
            rows: list.slice(0, 8).map(a => [a.airline, `${a.totalVolume.toLocaleString()} L`, `${a.count}`]),
          },
          action: { label: 'Open Commercial Reports', view: 'commercial-reports' },
          confidence: consumption.confidence,
        };
      } else {
        const consumption = await aiDataEngine.aggregateDailyConsumption(effectiveDateRange, ctx.flightLogs);
        response = {
          answer: `Top Flights by Uplift Volume (${formatDateLabel(effectiveDateRange)}):`,
          category: 'flight',
          dataSource: consumption.dataSource || 'BigQuery Full Dataset',
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          chartBars: makeBars(consumption.topFlights.slice(0, 8).map(f => ({ label: f.flightNumber, value: f.totalVolume })), 'L'),
          table: {
            title: 'Top Flights',
            columns: ['Flight', 'Total Volume', 'Ops'],
            rows: consumption.topFlights.slice(0, 10).map(f => [f.flightNumber, `${f.totalVolume.toLocaleString()} L`, `${f.count}`]),
          },
          action: { label: 'Explore Operations Archive', view: 'history', logTab: 'FLIGHT' },
          followUps: ['Top airlines last 30 days', 'Top equipment by volume this month'],
          confidence: consumption.confidence,
        };
      }
    }

    // ── 9. EQUIPMENT STATUS & UTILIZATION ─────────────────────────────────
    else if (intent === 'EQUIPMENT_STATUS_STATS') {
      const targetId = entities.vehicleIds[0];
      if (targetId) {
        const eqMatch = (ctx.equipment || []).find(e => compactCode(e.id) === compactCode(targetId));
        const usage = await aiDataEngine.aggregateEquipmentUsage(effectiveDateRange, targetId, ctx.flightLogs);
        const eqStat = usage.equipment[0];
        const brStat = usage.bridging[0];
        response = {
          answer: `Equipment Profile & Utilization — ${targetId} (${formatDateLabel(effectiveDateRange)}):` +
            (eqMatch ? `\n• Live Status: ${eqMatch.status.toUpperCase()} (${eqMatch.type})` : '') +
            (eqMatch?.maxCapacity ? `\n• On-Board Volume: ${Math.round(eqMatch.currentVolume || 0).toLocaleString()} / ${eqMatch.maxCapacity.toLocaleString()} L` : '') +
            (eqMatch?.maintenanceDetails?.description ? `\n• Maintenance: ${eqMatch.maintenanceDetails.jobType} — ${eqMatch.maintenanceDetails.description}` : '') +
            (eqStat ? `\n• Refueled Volume: ${eqStat.totalVolume.toLocaleString()} L across ${eqStat.opsCount} ops${eqStat.avgLpm ? ` (Avg ${eqStat.avgLpm} LPM)` : ''}` : '') +
            (brStat ? `\n• Bridging Loaded: ${brStat.totalVolume.toLocaleString()} L (${brStat.count} loads)` : ''),
          category: 'equipment',
          dataSource: `Live Fleet + ${usage.source}`,
          dateRangeUsed: formatDateLabel(effectiveDateRange),
          highlights: [
            { label: 'Unit', value: targetId },
            { label: 'Status', value: eqMatch?.status.toUpperCase() || 'UNKNOWN' },
            { label: 'Fuel Pumped', value: eqStat ? `${eqStat.totalVolume.toLocaleString()} L` : '0 L' },
            { label: 'Operations', value: eqStat ? `${eqStat.opsCount}` : '0' },
          ],
          action: { label: `Search ${targetId} in Archive`, view: 'history', logSearch: targetId, logTab: 'FLIGHT' },
          confidence: 'high',
        };
      } else {
        const list = ctx.equipment || [];
        const available = list.filter(e => e.status === EquipmentStatus.AVAILABLE);
        const inUse = list.filter(e => e.status === EquipmentStatus.IN_USE || e.status === EquipmentStatus.REFUELLING);
        const maint = list.filter(e => e.status === EquipmentStatus.MAINTENANCE || e.status === EquipmentStatus.OUT_OF_SERVICE);
        const maintLines = maint.slice(0, 6).map(e => [
          e.id,
          e.status,
          e.maintenanceDetails?.jobType || '-',
          e.maintenanceDetails?.expectedReturnDate || '-',
        ]);
        response = {
          answer: `Fleet Status Overview (${list.length} total assets):\n` +
            `• Available: ${available.length} units\n` +
            `• In Use / Refuelling: ${inUse.length} units\n` +
            `• Maintenance / Out of Service: ${maint.length} units`,
          category: 'equipment',
          dataSource: 'Live Fleet Telemetry',
          highlights: [
            { label: 'Total Fleet', value: `${list.length}` },
            { label: 'Available', value: `${available.length}` },
            { label: 'Active', value: `${inUse.length}` },
            { label: 'Maintenance/OOS', value: `${maint.length}` },
          ],
          chartBars: makeBars([
            { label: 'Available', value: available.length, color: 'success' },
            { label: 'In Use', value: inUse.length, color: 'primary' },
            { label: 'Maintenance / OOS', value: maint.length, color: maint.length > 0 ? 'error' : 'success' },
          ], 'units'),
          table: maintLines.length > 0 ? {
            title: 'Units in Maintenance / Out of Service',
            columns: ['Unit', 'Status', 'Job', 'ETA Return'],
            rows: maintLines,
          } : undefined,
          action: { label: 'Open Equipment Status', view: 'equipment' },
          followUps: ['Top equipment by volume this month', 'QC check status today'],
          confidence: 'high',
        };
      }
    }

    // ── 10. TANK STATUS ───────────────────────────────────────────────────
    else if (intent === 'TANK_STATUS') {
      const tanks = ctx.tanks || [];
      const tankMatch = entities.tankIds[0]
        ? tanks.find(t => t.id.includes(entities.tankIds[0]) || t.name.includes(entities.tankIds[0]))
        : tanks.find(t => q.includes(t.id.toLowerCase()) || q.includes(t.name.toLowerCase()));

      if (tankMatch) {
        const pct = tankMatch.capacity > 0 ? Math.round((tankMatch.currentLevel / tankMatch.capacity) * 100) : 0;
        const isLow = tankMatch.currentLevel < tankMatch.safeMinLevel;
        response = {
          answer: `Tank Status — ${tankMatch.name} (${tankMatch.id.toUpperCase()}):\n• Current Level: ${tankMatch.currentLevel.toLocaleString()} L (${pct}%)\n• Capacity: ${tankMatch.capacity.toLocaleString()} L\n• Safe Min: ${tankMatch.safeMinLevel.toLocaleString()} L\n• Health: ${isLow ? 'CRITICAL LOW' : 'NORMAL'}`,
          category: 'tank',
          dataSource: 'Live Tank Telemetry',
          highlights: [
            { label: 'Current Level', value: `${tankMatch.currentLevel.toLocaleString()} L` },
            { label: 'Fill %', value: `${pct}%` },
            { label: 'Ullage', value: `${Math.max(0, tankMatch.capacity - tankMatch.currentLevel).toLocaleString()} L` },
            { label: 'Status', value: isLow ? 'LOW' : 'NORMAL' },
          ],
          action: { label: 'Open Tank Inventory', view: 'stock' },
          followUps: ['How many days of Jet A-1 stock left?'],
          confidence: 'high',
        };
      } else {
        const totalVol = tanks.reduce((acc, t) => acc + (t.currentLevel || 0), 0);
        const totalCap = tanks.reduce((acc, t) => acc + (t.capacity || 0), 0);
        const avgPct = totalCap > 0 ? Math.round((totalVol / totalCap) * 100) : 0;
        response = {
          answer: `Bulk Storage Overview (${tanks.length} tanks):\n• Total Fuel On Hand: ${totalVol.toLocaleString()} L (${avgPct}% of ${totalCap.toLocaleString()} L capacity)`,
          category: 'tank',
          dataSource: 'Live Tank Telemetry',
          highlights: [
            { label: 'Total On Hand', value: `${totalVol.toLocaleString()} L` },
            { label: 'Capacity', value: `${avgPct}%` },
            { label: 'Ullage Space', value: `${Math.max(0, totalCap - totalVol).toLocaleString()} L` },
            { label: 'Active Tanks', value: `${tanks.length}` },
          ],
          chartBars: makeBars(
            tanks.map(t => ({
              label: `${t.name} (${t.capacity ? Math.round((t.currentLevel / t.capacity) * 100) : 0}%)`,
              value: t.currentLevel,
              color: t.currentLevel < t.safeMinLevel ? 'error' : 'primary',
            })),
            'L'
          ),
          action: { label: 'Open Tank Inventory', view: 'stock' },
          followUps: ['How many days of Jet A-1 stock left?', 'Bridging logs last week'],
          confidence: 'high',
        };
      }
    }

    // ── 11. BRIDGING / REFUELER LOADING ───────────────────────────────────
    else if (intent === 'BRIDGING_STATS') {
      const bridging = await aiDataEngine.aggregateBridgingStats(effectiveDateRange, { vehicleId: activeVehicle });
      response = {
        answer: `Refueler Loading & Bridging Summary (${formatDateLabel(effectiveDateRange)}):\n• Total Volume Loaded: ${bridging.totalVolume.toLocaleString()} L\n• Total Transfers: ${bridging.loadCount}\n• Average Transfer: ${bridging.avgVolume.toLocaleString()} L`,
        category: 'tank',
        dataSource: 'BigQuery Refueler Loading Log',
        dateRangeUsed: formatDateLabel(effectiveDateRange),
        highlights: [
          { label: 'Total Loaded', value: `${bridging.totalVolume.toLocaleString()} L` },
          { label: 'Transfers', value: `${bridging.loadCount}` },
          { label: 'Avg Load', value: `${bridging.avgVolume.toLocaleString()} L` },
        ],
        chartBars: bridging.byVehicle.length > 0
          ? makeBars(bridging.byVehicle.slice(0, 6).map(v => ({ label: v.vehicleId, value: v.totalVolume })), 'L')
          : undefined,
        action: { label: 'Open Bridging Archive', view: 'history', logTab: 'BRIDGING', logSearch: activeVehicle || '' },
        confidence: bridging.confidence,
      };
    }

    // ── 12. FILLING STATIONS (LFS / AFS) ──────────────────────────────────
    else if (intent === 'FILLING_STATION_STATS') {
      const fs = await aiDataEngine.aggregateFillingStationStats(effectiveDateRange, ctx.fillingStationLogs);
      response = {
        answer: `Filling Stations Summary (${formatDateLabel(effectiveDateRange)}):\n• Total Issued: ${fs.totalVolume.toLocaleString()} L across ${fs.opsCount} transactions.`,
        category: 'tank',
        dataSource: fs.source,
        dateRangeUsed: formatDateLabel(effectiveDateRange),
        highlights: [
          { label: 'Total Volume', value: `${fs.totalVolume.toLocaleString()} L` },
          { label: 'Transactions', value: `${fs.opsCount}` },
        ],
        table: fs.breakdown.length > 0 ? {
          title: 'Station & Product Breakdown',
          columns: ['Station', 'Product', 'Volume', 'Ops'],
          rows: fs.breakdown.map(b => [b.station, b.fuelType, `${b.totalVolume.toLocaleString()} L`, `${b.opsCount}`]),
        } : undefined,
        action: { label: 'Open Filling Station Archive', view: 'history', logTab: 'FILLING_STATION' },
        confidence: fs.opsCount > 0 ? 'high' : 'none',
      };
    }

    // ── 13. MARINE & SEAPLANE STATS ───────────────────────────────────────
    else if (intent === 'MARINE_SEAPLANE_STATS') {
      const consumption = await aiDataEngine.aggregateDailyConsumption(effectiveDateRange, ctx.flightLogs);
      const seaCat = consumption.byCategory.find(c => c.category === 'SEA');
      const marCat = consumption.byCategory.find(c => c.category === 'LOCAL');
      response = {
        answer: `Seaplane & Marine Loading Summary (${formatDateLabel(effectiveDateRange)}):\n` +
          `• Seaplane (SEA): ${(seaCat?.volume || 0).toLocaleString()} L (${seaCat?.count || 0} ops)\n` +
          `• Marine / Local Sales: ${(marCat?.volume || 0).toLocaleString()} L (${marCat?.count || 0} ops)`,
        category: 'flight',
        dataSource: consumption.dataSource || 'BigQuery Full Dataset',
        dateRangeUsed: formatDateLabel(effectiveDateRange),
        highlights: [
          { label: 'Seaplane', value: `${(seaCat?.volume || 0).toLocaleString()} L` },
          { label: 'Seaplane Ops', value: `${seaCat?.count || 0}` },
          { label: 'Marine/Local', value: `${(marCat?.volume || 0).toLocaleString()} L` },
          { label: 'Marine Ops', value: `${marCat?.count || 0}` },
        ],
        action: { label: 'Open Seaplane Archive', view: 'history', logTab: 'SEAPLANE' },
        confidence: consumption.confidence,
      };
    }

    // ── 14. STAFF LOOKUP & SHIFT ROSTER ───────────────────────────────────
    else if (intent === 'STAFF_LOOKUP_WORKLOAD') {
      const staffList = ctx.staff || [];
      if (entities.staffMatch) {
        const s = entities.staffMatch;
        response = {
          answer: `Staff Record Found — ${s.name} (RC: ${s.employeeId}):\n• Role: ${s.role.replace(/_/g, ' ')}\n• Designation: ${s.designation || '-'}\n• Status: ${(s.currentStatus || s.status).toUpperCase()}\n• Email: ${s.email || 'None'}${s.phone ? `\n• Phone: ${s.phone}` : ''}`,
          category: 'staff',
          dataSource: 'Live Staff Directory',
          highlights: [
            { label: 'Name', value: s.name },
            { label: 'RC Number', value: s.employeeId },
            { label: 'Role', value: s.role.replace(/_/g, ' ') },
            { label: 'Status', value: (s.currentStatus || s.status).toUpperCase() },
          ],
          action: { label: 'Open Staff Tracker', view: 'staff-tracker' },
          confidence: 'high',
        };
      } else {
        const activeCount = staffList.filter(s => s.status === 'active').length;
        const onlineCount = staffList.filter(s => s.currentStatus === 'ONLINE' || s.currentStatus === 'ON_JOB').length;
        const attendees: string[] = ctx.briefingInfo?.staffAssignments?.attendees || [];
        const onDutyNames = attendees
          .map(id => staffList.find(s => s.id === id)?.name)
          .filter(Boolean) as string[];
        response = {
          answer: `Staff & Shift Duty Overview:\n• Total Registered: ${staffList.length} (${activeCount} active)\n• Currently Online / On Job: ${onlineCount}\n• Shift Briefing Attendees: ${attendees.length}` +
            (onDutyNames.length > 0 ? `\n• On Duty Sample: ${onDutyNames.slice(0, 8).join(', ')}` : ''),
          category: 'staff',
          dataSource: 'Live Staff & Shift Briefing',
          highlights: [
            { label: 'Registered', value: `${staffList.length}` },
            { label: 'Active', value: `${activeCount}` },
            { label: 'Online / On Job', value: `${onlineCount}` },
            { label: 'On Shift', value: `${attendees.length}` },
          ],
          action: { label: 'Open Shift Briefing', view: 'briefing' },
          followUps: ['Top operators last 30 days'],
          confidence: 'high',
        };
      }
    }

    // ── 15. DELAY ANALYSIS ────────────────────────────────────────────────
    else if (intent === 'DELAY_ANALYSIS') {
      const delays = (ctx.delayLogs || []).filter(d => {
        if (!d.date) return true;
        return d.date >= effectiveDateRange.startDate && d.date <= effectiveDateRange.endDate;
      });
      const disputed = delays.filter(d => d.status === 'DISPUTED').length;
      const pending = delays.filter(d => !d.status || d.status === 'PENDING').length;
      const byCode = new Map<string, number>();
      delays.forEach(d => {
        const c = d.delayCode || 'N/A';
        byCode.set(c, (byCode.get(c) || 0) + 1);
      });
      const topCodes = Array.from(byCode.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);

      response = {
        answer: delays.length > 0
          ? `Delay Records Analysis (${formatDateLabel(effectiveDateRange)}): ${delays.length} delay record${delays.length === 1 ? '' : 's'} logged (${pending} pending response, ${disputed} disputed).`
          : `No delay logs recorded in ${formatDateLabel(effectiveDateRange)}.`,
        category: 'flight',
        dataSource: 'Live Delay Records Log',
        dateRangeUsed: formatDateLabel(effectiveDateRange),
        highlights: [
          { label: 'Total Delays', value: `${delays.length}` },
          { label: 'Pending', value: `${pending}` },
          { label: 'Disputed', value: `${disputed}` },
          { label: 'Top Code', value: topCodes[0] ? `Code ${topCodes[0][0]}` : 'None' },
        ],
        table: delays.length > 0 ? {
          title: 'Recent Delay Records',
          columns: ['Date', 'Flight', 'Code', 'Reason', 'Status'],
          rows: delays.slice(0, 6).map(d => [d.date, d.flightNumber, d.delayCode, d.delayReason.slice(0, 28), d.status || 'PENDING']),
        } : undefined,
        action: { label: 'Open Refueling Performance', view: 'performance' },
        confidence: delays.length > 0 ? 'high' : 'medium',
      };
    }

    // ── 16. QC COMPLIANCE ─────────────────────────────────────────────────
    else if (intent === 'QC_COMPLIANCE') {
      const checks = (ctx.qcEquipmentChecks || []).filter(c => c.operationalDate === todayIso);
      const samples = (ctx.qcSamplingLogs || []).filter(s => s.operationalDate === todayIso);
      const defects = checks.filter(c => c.overallStatus === 'DEFECT_REPORTED' || c.overallStatus === 'HOLD').length;
      const failedSamples = samples.filter(s => s.overallResult === 'FAILED_HOLD').length;
      const pendingReview = [...checks, ...samples].filter(x => x.status === 'SUBMITTED').length;

      response = {
        answer: `Quality Control Compliance (${todayIso}):\n` +
          `• OM-001 Equipment Checks Today: ${checks.length} (${defects} defect/hold)\n` +
          `• Daily Sampling Logs (O-003 / O-003-I): ${samples.length} (${failedSamples} failed/hold)\n` +
          `• Forms Awaiting Supervisor Review: ${pendingReview}`,
        category: 'equipment',
        dataSource: 'Live QC Module',
        dateRangeUsed: `Today (${todayIso})`,
        highlights: [
          { label: 'OM-001 Checks', value: `${checks.length}` },
          { label: 'Sampling Logs', value: `${samples.length}` },
          { label: 'Defects / Hold', value: `${defects + failedSamples}` },
          { label: 'Pending Review', value: `${pendingReview}` },
        ],
        action: { label: 'Open Quality Control', view: 'qc-checks' },
        confidence: 'high',
      };
    }

    // ── 17. FINANCE OVERVIEW (Fixed camelCase CustomerAccount properties!) ─
    else if (intent === 'FINANCE_OVERVIEW') {
      if (!ctx.userRole || !FINANCE_ALLOWED_ROLES.has(ctx.userRole)) {
        response = {
          answer: 'Finance account balances and billing details are restricted to authorized Finance, Commercial, Executive, and Admin roles.',
          category: 'finance',
          dataSource: 'RBAC Policy',
        };
      } else {
        const customers = ctx.financeCustomers || [];
        const custMatch = customers.find(c => c?.name && q.includes(String(c.name).toLowerCase()));
        if (custMatch) {
          const curr = custMatch.currency || 'USD';
          const running = Number(custMatch.runningBalance ?? 0);
          const opening = Number(custMatch.openingBalance ?? 0);
          const advance = Number(custMatch.advanceBalance ?? 0);
          const est5 = Number(custMatch.estimated5DaysSales ?? 0);
          const balLiters = custMatch.balanceLiters != null ? Number(custMatch.balanceLiters) : undefined;
          response = {
            answer: `Finance Account Summary — ${custMatch.name}:\n• Classification: ${custMatch.classification}\n• Running Balance: ${curr} ${running.toLocaleString()}\n• Opening Balance: ${curr} ${opening.toLocaleString()}` +
              (custMatch.classification === 'ADVANCE' ? `\n• Advance Balance: ${curr} ${advance.toLocaleString()}` : '') +
              `\n• Estimated 5-Day Sales: ${curr} ${est5.toLocaleString()}` +
              (balLiters !== undefined ? `\n• Liters Equivalent: ${Math.round(balLiters).toLocaleString()} L` : ''),
            category: 'finance',
            dataSource: 'Live Finance Context',
            highlights: [
              { label: 'Classification', value: custMatch.classification },
              { label: 'Running Balance', value: `${curr} ${running.toLocaleString()}` },
              { label: '5-Day Est.', value: `${curr} ${est5.toLocaleString()}` },
              { label: 'Credit Limit', value: `${curr} ${Number(custMatch.creditLimit ?? 0).toLocaleString()}` },
            ],
            action: { label: 'Open Finance & Billing', view: 'finance' },
            confidence: 'high',
          };
        } else {
          const advanceAccounts = customers.filter(c => c.classification === 'ADVANCE');
          const lowAdvance = advanceAccounts.filter(c => Number(c.advanceBalance ?? c.runningBalance ?? 0) < Number(c.estimated5DaysSales ?? 0));
          const rows = (lowAdvance.length > 0 ? lowAdvance : customers).slice(0, 8).map(c => [
            String(c.name || '-'),
            String(c.classification || '-'),
            `${c.currency || 'USD'} ${Number(c.runningBalance ?? c.advanceBalance ?? 0).toLocaleString()}`,
            `${c.currency || 'USD'} ${Number(c.estimated5DaysSales ?? 0).toLocaleString()}`,
          ]);
          response = {
            answer: `Finance Master Overview: ${customers.length} total accounts (${advanceAccounts.length} Advance accounts, ${lowAdvance.length} below 5-day sales coverage).`,
            category: 'finance',
            dataSource: 'Live Finance Context',
            highlights: [
              { label: 'Accounts', value: `${customers.length}` },
              { label: 'Advance', value: `${advanceAccounts.length}` },
              { label: 'Watch / Low Cover', value: `${lowAdvance.length}` },
            ],
            table: rows.length > 0 ? {
              title: lowAdvance.length > 0 ? 'Advance Accounts Below 5-Day Cover' : 'Key Customer Accounts',
              columns: ['Customer', 'Type', 'Balance', '5-Day Est.'],
              rows,
            } : undefined,
            action: { label: 'Open Finance Module', view: 'finance' },
            confidence: 'high',
          };
        }
      }
    }

    // ── 18. OPERATIONAL BRIEFING & ALERTS ─────────────────────────────────
    else if (intent === 'OPERATIONAL_BRIEFING_ALERTS') {
      const activeAlerts = (ctx.alerts || []).filter(a => !a.acknowledged);
      const critCount = activeAlerts.filter(a => a.severity === 'critical').length;
      const pendingJobs = (ctx.flightJobs || []).filter(j => j.status === 'PENDING').length;
      const inProgJobs = (ctx.flightJobs || []).filter(j => j.status === 'IN_PROGRESS').length;
      const completedJobs = (ctx.flightJobs || []).filter(j => j.status === 'COMPLETED').length;
      const maintEq = (ctx.equipment || []).filter(e => e.status === EquipmentStatus.MAINTENANCE || e.status === EquipmentStatus.OUT_OF_SERVICE).length;
      const vvip = ctx.briefingInfo?.staffAssignments?.vvipFlights || [];

      response = {
        answer: `Live Operational Briefing (${todayIso}):\n` +
          `• Active Flight Jobs: ${pendingJobs} pending • ${inProgJobs} in progress • ${completedJobs} completed\n` +
          `• Active Alerts: ${activeAlerts.length} unacknowledged (${critCount} critical)\n` +
          `• Fleet Maintenance/OOS: ${maintEq} units` +
          (vvip.length > 0 ? `\n• VVIP Flights Today: ${vvip.map((v: any) => v.flightNumber).join(', ')}` : ''),
        category: 'general',
        dataSource: 'Live Operational Telemetry',
        dateRangeUsed: `Today (${todayIso})`,
        highlights: [
          { label: 'Pending Jobs', value: `${pendingJobs}` },
          { label: 'In Progress', value: `${inProgJobs}` },
          { label: 'Active Alerts', value: `${activeAlerts.length}` },
          { label: 'Maint / OOS', value: `${maintEq}` },
        ],
        table: activeAlerts.length > 0 ? {
          title: 'Active Alerts',
          columns: ['Severity', 'Flight/Type', 'Message'],
          rows: activeAlerts.slice(0, 5).map(a => [a.severity.toUpperCase(), a.flightNumber || a.alertType || '-', a.message.slice(0, 48)]),
        } : undefined,
        action: { label: 'Open Operations Dashboard', view: 'dashboard' },
        followUps: ['How many days of Jet A-1 stock left?', 'Fleet status and equipment in maintenance', 'Today\'s Jet A-1 sales summary'],
        confidence: 'high',
      };
    }

    // ── DEFAULT SMART GUIDE ───────────────────────────────────────────────
    if (!response) {
      response = {
        answer: `I am your ML-powered MACL FMS Assistant. Ask naturally about live operations or historical logs:\n\n` +
          `• Sales & Comparisons: "Total fuel sales last 7 days" or "Compare this month vs last month"\n` +
          `• Flight ML Forecasts: "Predict next uplift for SU321" or "Average uplift for EK652"\n` +
          `• Anomaly Detection: "Any uplift anomalies this month?"\n` +
          `• Tank Runway: "How many days of Jet A-1 stock left?"\n` +
          `• Fleet & QC: "Equipment in maintenance" or "QC compliance today"\n` +
          `• Archive Lookups: "Find ticket MLE-451200" or "Logs for 8Q-IAI"\n` +
          `• Crew & Delays: "Who is on duty today?" or "Flight delays this month"`,
        category: 'general',
        dataSource: 'FMS Operations Engine',
        followUps: [
          'Today\'s operational briefing',
          'How many days of Jet A-1 stock left?',
          'Top 10 flights last 30 days',
        ],
        action: { label: 'Explore Operations Dashboard', view: 'dashboard' },
      };
    }

    const decorated = decorate(response);
    const finalResponse = await maybeEnhanceWithLLM(rawQuery, decorated);

    updatedConvCtx.history = [
      ...(updatedConvCtx.history || []).slice(-8),
      { role: 'ai', text: finalResponse.answer.slice(0, 300), intent },
    ];

    return { response: finalResponse, updatedConvCtx };
  },
};
