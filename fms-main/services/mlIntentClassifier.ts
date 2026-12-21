/**
 * mlIntentClassifier.ts — TF-IDF + N-gram + k-NN/Centroid Hybrid ML Intent Classifier & Entity Extractor
 *
 * Classifies natural-language operational questions across 19 intents (18 domain + GENERAL)
 * with calibrated softmax probability confidence using:
 *  - Domain-synonym normalized unigrams
 *  - Word bigrams
 *  - Character 3-grams (provides inherent typo resilience)
 *  - Centroid + top-k nearest-neighbor cosine similarity
 *  - Structural entity priors (flight codes, tickets, regs, RC numbers, vehicles, airlines, comparison ranges)
 */

import { normalizeText, compactCode, damerauLevenshtein, expandSynonyms } from './searchEngine';
import { AIRLINE_MAP } from './aiDataEngine';
import { parseComparisonDateRanges, ParsedDateRange } from './dateParser';
import { StaffMember, FlightJob, FlightLog, Tank, Equipment, InternationalSchedule } from '../types';

export type MLQueryIntent =
  | 'FLIGHT_UPLIFT'
  | 'AIRLINE_ANALYTICS'
  | 'SALES_CONSUMPTION'
  | 'TOP_RANKING'
  | 'PERIOD_COMPARISON'
  | 'ANOMALY_DETECTION'
  | 'FORECAST_RUNWAY'
  | 'TANK_STATUS'
  | 'EQUIPMENT_STATUS_STATS'
  | 'BRIDGING_STATS'
  | 'FILLING_STATION_STATS'
  | 'MARINE_SEAPLANE_STATS'
  | 'STAFF_LOOKUP_WORKLOAD'
  | 'DELAY_ANALYSIS'
  | 'QC_COMPLIANCE'
  | 'TICKET_LOG_LOOKUP'
  | 'FINANCE_OVERVIEW'
  | 'OPERATIONAL_BRIEFING_ALERTS'
  | 'GENERAL';

export interface EntityContext {
  staff?: StaffMember[];
  flightJobs?: FlightJob[];
  flightLogs?: FlightLog[];
  tanks?: Tank[];
  equipment?: Equipment[];
  financeCustomers?: any[];
  internationalSchedules?: InternationalSchedule[];
}

export interface ExtractedEntities {
  flightCodes: string[];
  airlines: Array<{ key: string; name: string; code: string; prefix: string }>;
  aircraftRegs: string[];
  ticketNumber: string | null;
  vehicleIds: string[];
  tankIds: string[];
  rcNumber: string | null;
  staffMatch: StaffMember | null;
  standNumber: string | null;
  fuelProduct: 'Jet A-1' | 'Diesel' | 'Petrol' | null;
  station: 'LFS' | 'AFS' | null;
  rankingDimension: 'flights' | 'airlines' | 'equipment' | 'operators' | 'aircraft' | null;
  dualDateRanges: [ParsedDateRange, ParsedDateRange] | null;
  isForecastAsk: boolean;
  isAnomalyAsk: boolean;
  isTicketLookupAsk: boolean;
}

export interface IntentClassificationResult {
  intent: MLQueryIntent;
  confidence: number; // 0..1 calibrated probability
  runnerUpIntent: MLQueryIntent;
  runnerUpConfidence: number;
  scores: Record<MLQueryIntent, number>;
}

// ── Curated Labeled Training Corpus (~240 examples across 18 intents) ───────

const TRAINING_CORPUS: Record<Exclude<MLQueryIntent, 'GENERAL'>, string[]> = {
  FLIGHT_UPLIFT: [
    'how much fuel does SU321 usually uplift',
    'average fuel uplift for EK652',
    'predict next uplift for QR675',
    'fuel history for flight SQ451',
    'uplift trend for BA061',
    'typical fuel volume for UL102',
    'expected fuel load for TK731',
    'what is the average fuel uplifted by EY279',
    'median uplift and range for SU320',
    'how many liters did FZ1570 take',
    'flight fuel stats for EK650 last month',
    'regression forecast for flight SU321 uplift',
    'standard deviation of fuel uplift for QR671',
  ],
  AIRLINE_ANALYTICS: [
    'show emirates flight numbers and uplifts',
    'aeroflot flights history and total fuel',
    'how much fuel did qatar airways uplift this month',
    'total volume for singapore airlines',
    'maldivian airline breakdown',
    'srilankan airlines fuel consumption',
    'all flights for turkish airlines',
    'etihad airways share of fuel sales',
    'indigo flight uplift summary',
    'british airways fuel stats',
    'flydubai uplift records',
    'airline breakdown for last week',
    'carrier uplift report for ek',
  ],
  SALES_CONSUMPTION: [
    'total fuel sales today',
    'how much fuel was sold yesterday',
    'jet a1 consumption last week',
    'total volume uplifted this month',
    'daily average fuel sales',
    'fuel sales summary between july 1 and july 15',
    'how much jet a1 was pumped last 30 days',
    'monthly fuel usage breakdown',
    'revenue volume sold this week',
    'operational uplift summary by category',
    'how many liters did we dispense today',
    'total international and domestic fuel sold',
    'sales report for december',
  ],
  TOP_RANKING: [
    'top 10 flights by fuel volume',
    'busiest flights last month',
    'highest fuel uplift flights',
    'top airlines by consumption',
    'which airline consumed the most fuel',
    'ranking of refuellers by volume',
    'most used equipment this week',
    'top operators by number of flights',
    'which operator fuelled the most',
    'biggest aircraft fuel uplifts',
    'leaderboard of flights last 30 days',
    'most fuel intensive routes',
    'top 5 customers by volume',
  ],
  PERIOD_COMPARISON: [
    'compare this week vs last week',
    'compare this month versus last month',
    'difference between january and february sales',
    'fuel sales comparison 2025 vs 2026',
    'how did ek652 compare last month vs previous month',
    'compare last 7 days vs previous 7 days',
    'week over week fuel change',
    'month over month uplift comparison',
    'compare q1 vs q2',
    'versus previous period',
    'compare march and april consumption',
    'change in fuel volume compared to last year',
  ],
  ANOMALY_DETECTION: [
    'any uplift anomalies this month',
    'detect unusual fuel uplifts',
    'outliers in flight refueling volume',
    'abnormal fuel consumption spikes',
    'weird or suspicious fuel volumes',
    'flights with unusually high uplift',
    'flights with abnormally low fuel uplift',
    'check for data anomalies in logs',
    'z score outliers last 30 days',
    'unexpected volume jumps or drops',
    'irregular refueling amounts',
    'spot outliers in jet a1 logs',
  ],
  FORECAST_RUNWAY: [
    'how many days of jet a1 stock left',
    'when will we run out of fuel',
    'stock runway and forecast',
    'projected fuel depletion date',
    'days of cover remaining in tanks',
    'predict next week fuel demand',
    'demand forecast for next 7 days',
    'is our next shipment arriving in time',
    'upcoming tanker arrival vs stock level',
    'will we hit dead stock before shipment',
    'fuel consumption forecast',
    'expected burn rate this month',
    'inventory coverage days',
  ],
  TANK_STATUS: [
    'what is tank 101 level',
    'bulk storage tank levels',
    'current jet a1 inventory in tanks',
    'how full are the tanks',
    'which tank is low',
    'show all tank capacities and status',
    'safe minimum level for tank 102',
    'active service tank status',
    'tank farm overview',
    'ullage and stock on hand',
    'diesel tank level',
    'petrol storage tank status',
  ],
  EQUIPMENT_STATUS_STATS: [
    'fleet status and equipment in maintenance',
    'show available refuellers',
    'which vehicles are out of service',
    'breakdown status of equipment',
    'status of RF-04',
    'how much fuel did RF-02 pump last week',
    'hydrant dispenser HD-01 usage stats',
    'equipment utilization report',
    'refueller fleet health',
    'how many bowsers are available',
    'maintenance work on refuelers',
    'list all hydrant dispensers',
    'equip status right now',
    'equipment currently in use',
  ],
  BRIDGING_STATS: [
    'bridging logs last week',
    'refueler loading volume this month',
    'how much fuel was transferred from tank to refueler',
    'depot loading stats',
    'tanker to bowser transfer summary',
    'loading trips for RF-03',
    'total volume loaded into refuellers',
    'bridging transfers by source tank',
    'refueller replenishment log summary',
    'loading operations today',
  ],
  FILLING_STATION_STATS: [
    'filling station diesel sales today',
    'lfs and afs petrol volume last week',
    'landside filling station report',
    'airside station diesel consumption',
    'ground vehicle fueling summary',
    'how much diesel was issued at lfs',
    'petrol dispensed this month',
    'top ground vehicles at filling station',
    'afs station log summary',
    'diesel vs petrol station totals',
  ],
  MARINE_SEAPLANE_STATS: [
    'seaplane fuel volume this month',
    'tma seaplane uplifts',
    'marine loading vessel sales',
    'local sales and barge deliveries',
    'how much fuel went to vessels',
    'seaplane pump totals last week',
    'marine tanker discharge history',
    'shipments received recently',
    'manta air seaplane fuel',
    'dhc-6 seaplane uplift stats',
  ],
  STAFF_LOOKUP_WORKLOAD: [
    'who is A-6600',
    'search staff member',
    'who is on duty today',
    'shift briefing roster and attendees',
    'find employee rc number',
    'how many active staff are registered',
    'contact details for operator',
    'who is the duty supervisor',
    'active officers on morning shift',
    'list staff on evening shift',
    'personnel status and role',
    'lookup employee email',
    'staff tracker online count',
  ],
  DELAY_ANALYSIS: [
    'flight delays this month',
    'delay records and codes',
    'why was flight delayed',
    'aocc delay summary',
    'most common delay codes',
    'disputed refueling delays',
    'late fueling incidents',
    'delay log breakdown by airline',
    'which flights had delays last week',
    'fuel team delay response status',
  ],
  QC_COMPLIANCE: [
    'quality control status today',
    'qc check compliance',
    'om-001 inspection results',
    'o-003 sampling logs',
    'any qc defects or holds',
    'vehicles failing daily inspection',
    'water and sediment check results',
    'density at 15c and conductivity',
    'which refuellers completed qc',
    'pending qc reviews',
    'jig compliance summary',
  ],
  TICKET_LOG_LOOKUP: [
    'find ticket MLE-451200',
    'lookup delivery ticket number',
    'search invoice number 451200',
    'show logs for aircraft reg 8Q-IAI',
    'history for tail A6-EEO',
    'what flights refueled at stand 12',
    'lookup pit number 45',
    'find record for delivery number',
    'search archive for registration',
    'who signed ticket number',
  ],
  FINANCE_OVERVIEW: [
    'finance customer balance',
    'what is emirates running balance',
    'advance customers with low balance',
    'credit limit overview',
    'prepayment balance summary',
    'billing and customer accounts',
    'estimated 5 days sales per customer',
    'who has negative or low advance balance',
    'finance master overview',
    'customer balance in liters',
    'show top credit accounts',
    'account status for qatar airways',
  ],
  OPERATIONAL_BRIEFING_ALERTS: [
    'give me today operational briefing',
    'active alerts right now',
    'critical alerts summary',
    'what is happening right now',
    'daily status overview',
    'morning shift summary',
    'pending flight jobs today',
    'vvip flights today',
    'briefing notes and diesel needs',
    'system status snapshot',
    'any urgent warnings',
  ],
};

// ── Vectorizer & TF-IDF Index ───────────────────────────────────────────────

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'of', 'to', 'in', 'for', 'on', 'at', 'by', 'with', 'from', 'as',
  'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will',
  'me', 'my', 'we', 'our', 'you', 'your', 'please', 'tell', 'give', 'show', 'get',
  'about', 'and', 'or', 'it', 'its', 'that', 'this', 'there',
]);

function extractFeatures(rawText: string): string[] {
  const norm = normalizeText(rawText).replace(/[^a-z0-9\s\-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!norm) return [];

  const rawWords = norm.split(/\s+/).filter(Boolean);
  const words = rawWords.filter(w => !STOP_WORDS.has(w) || rawWords.length <= 2);
  const features: string[] = [];

  // Unigrams + light synonym expansion
  for (const w of words) {
    features.push(`u:${w}`);
    const syns = expandSynonyms(w);
    for (const s of syns.slice(0, 3)) {
      features.push(`s:${s}`);
    }
  }

  // Word bigrams
  for (let i = 0; i < words.length - 1; i++) {
    features.push(`b:${words[i]}_${words[i + 1]}`);
  }

  // Character 3-grams for typo tolerance
  for (const w of words) {
    if (w.length < 3) continue;
    const padded = `<${w}>`;
    for (let i = 0; i <= padded.length - 3; i++) {
      features.push(`c:${padded.slice(i, i + 3)}`);
    }
  }

  return features;
}

type SparseVector = Map<string, number>;

function computeNorm(vec: SparseVector): number {
  let sum = 0;
  vec.forEach(v => { sum += v * v; });
  return Math.sqrt(sum);
}

function cosineSim(a: SparseVector, normA: number, b: SparseVector, normB: number): number {
  if (normA === 0 || normB === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  small.forEach((v, k) => {
    const bv = large.get(k);
    if (bv !== undefined) dot += v * bv;
  });
  return dot / (normA * normB);
}

interface TrainedDoc {
  intent: Exclude<MLQueryIntent, 'GENERAL'>;
  vec: SparseVector;
  norm: number;
}

interface ModelState {
  idf: Map<string, number>;
  docs: TrainedDoc[];
  centroids: Map<Exclude<MLQueryIntent, 'GENERAL'>, { vec: SparseVector; norm: number }>;
}

let cachedModel: ModelState | null = null;

function buildModel(): ModelState {
  const rawDocs: Array<{ intent: Exclude<MLQueryIntent, 'GENERAL'>; feats: string[] }> = [];
  const df = new Map<string, number>();

  for (const [intentKey, examples] of Object.entries(TRAINING_CORPUS) as Array<[Exclude<MLQueryIntent, 'GENERAL'>, string[]]>) {
    for (const ex of examples) {
      const feats = extractFeatures(ex);
      rawDocs.push({ intent: intentKey, feats });
      const seen = new Set(feats);
      seen.forEach(f => df.set(f, (df.get(f) || 0) + 1));
    }
  }

  const N = rawDocs.length;
  const idf = new Map<string, number>();
  df.forEach((count, feat) => {
    // Sublinear weight: unigrams/bigrams stronger than char-3grams/synonyms
    const typeMult = feat.startsWith('b:') ? 1.35 : feat.startsWith('u:') ? 1.15 : feat.startsWith('s:') ? 0.55 : 0.42;
    idf.set(feat, (Math.log((N + 1) / (count + 1)) + 1) * typeMult);
  });

  const vectorize = (feats: string[]): SparseVector => {
    const tf = new Map<string, number>();
    for (const f of feats) tf.set(f, (tf.get(f) || 0) + 1);
    const vec: SparseVector = new Map();
    tf.forEach((count, f) => {
      const w = idf.get(f);
      if (w !== undefined) {
        vec.set(f, (1 + Math.log(count)) * w);
      }
    });
    return vec;
  };

  const docs: TrainedDoc[] = [];
  const centroidSums = new Map<Exclude<MLQueryIntent, 'GENERAL'>, SparseVector>();
  const centroidCounts = new Map<Exclude<MLQueryIntent, 'GENERAL'>, number>();

  for (const rd of rawDocs) {
    const vec = vectorize(rd.feats);
    const norm = computeNorm(vec);
    docs.push({ intent: rd.intent, vec, norm });

    if (!centroidSums.has(rd.intent)) {
      centroidSums.set(rd.intent, new Map());
      centroidCounts.set(rd.intent, 0);
    }
    const cSum = centroidSums.get(rd.intent)!;
    // Normalize each example vector before averaging into intent centroid
    if (norm > 0) {
      vec.forEach((v, k) => cSum.set(k, (cSum.get(k) || 0) + v / norm));
    }
    centroidCounts.set(rd.intent, (centroidCounts.get(rd.intent) || 0) + 1);
  }

  const centroids = new Map<Exclude<MLQueryIntent, 'GENERAL'>, { vec: SparseVector; norm: number }>();
  centroidSums.forEach((cSum, intent) => {
    const cnt = centroidCounts.get(intent) || 1;
    const avgVec: SparseVector = new Map();
    cSum.forEach((v, k) => avgVec.set(k, v / cnt));
    centroids.set(intent, { vec: avgVec, norm: computeNorm(avgVec) });
  });

  return { idf, docs, centroids };
}

function getModel(): ModelState {
  if (!cachedModel) {
    cachedModel = buildModel();
  }
  return cachedModel;
}

// ── Entity Extractor ────────────────────────────────────────────────────────

const NON_FLIGHT_PREFIXES = new Set([
  'RF', 'HD', 'DT', 'TK', 'ON', 'IN', 'AT', 'TO', 'OF', 'BY', 'OR', 'NO', 'PM', 'AM', 'VS',
  'Q1', 'Q2', 'Q3', 'Q4', 'OM', 'LFS', 'AFS', 'MVR', 'USD', 'MLE', 'INT', 'DOM', 'SEA', 'STD',
  'ETA', 'LPM', 'PSI', 'OCT', 'NOV', 'DEC', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP',
]);

export function extractEntities(query: string, ctx: EntityContext = {}): ExtractedEntities {
  const q = query.trim();
  const ql = q.toLowerCase();

  // 1. Flight codes (allow multiple e.g. "compare EK652 vs QR675")
  const flightCodes: string[] = [];
  const fltRegex = /\b([A-Za-z]{2}|[0-9][A-Za-z]|[A-Za-z][0-9])\s*(\d{2,4})\b/g;
  let fm: RegExpExecArray | null;
  while ((fm = fltRegex.exec(q)) !== null) {
    const prefix = fm[1].toUpperCase();
    const digits = fm[2];
    const code = `${prefix}${digits}`;
    if (NON_FLIGHT_PREFIXES.has(prefix)) continue;
    // Exclude years like "IN2026" or "ON2025" or tank names like "T101"
    if (/^(19|20)\d{2}$/.test(digits) && ['IN', 'ON', 'OF', 'BY', 'TO', 'YR'].includes(prefix)) continue;
    // Exclude aircraft regs like 8Q-IAI (letters after hyphen) — handled separately
    if (!flightCodes.includes(code)) {
      flightCodes.push(code);
    }
  }
  // Explicit allow for TK (Turkish Airlines) when followed by 2-4 digits
  const tkMatch = q.match(/\b(TK)\s*(\d{2,4})\b/i);
  if (tkMatch) {
    const code = `TK${tkMatch[2]}`;
    if (!flightCodes.includes(code)) flightCodes.push(code);
  }

  // 2. Aircraft registrations (e.g. 8Q-IAI, A6-EEO, VP-B.., 4R-ABL)
  const aircraftRegs: string[] = [];
  const regRegex = /\b([A-Z0-9]{1,2}-[A-Z]{2,5})\b/gi;
  let rm: RegExpExecArray | null;
  while ((rm = regRegex.exec(q)) !== null) {
    const r = rm[1].toUpperCase();
    // Skip RC numbers like A-6600 (all digits after hyphen), equipment like RF-04, forms like OM-001
    if (!/^[A-Z0-9]{1,2}-\d+$/.test(r) && !['RF', 'HD', 'DT', 'OM'].includes(r.split('-')[0])) {
      if (!aircraftRegs.includes(r)) aircraftRegs.push(r);
    }
  }

  // 3. Ticket number (MLE-123456 or standalone 6-digit number)
  let ticketNumber: string | null = null;
  const mleTicketMatch = q.match(/\b(MLE-[A-Z0-9\-]*\d{4,8})\b/i);
  if (mleTicketMatch) {
    ticketNumber = mleTicketMatch[1].toUpperCase();
  } else if (/\b(ticket|invoice|delivery|receipt|docket)\b/i.test(q)) {
    const numMatch = q.match(/\b(\d{5,7})\b/);
    if (numMatch) ticketNumber = numMatch[1];
  } else {
    const sixDigit = q.match(/\b(\d{6})\b/);
    if (sixDigit && !/\b(liters?|ltr|volume|sales)\b/i.test(q)) {
      ticketNumber = sixDigit[1];
    }
  }

  // 4. Vehicle / Equipment IDs
  const vehicleIds: string[] = [];
  const vehRegex = /\b((?:RF|HD|DT)[\s\-]?\d{1,2})\b/gi;
  let vm: RegExpExecArray | null;
  while ((vm = vehRegex.exec(q)) !== null) {
    const norm = vm[1].toUpperCase().replace(/[\s\-]/g, '');
    const formatted = norm.replace(/^([A-Z]+)(\d+)$/, (_, p, n) => `${p}-${n.padStart(2, '0')}`);
    if (!vehicleIds.includes(formatted)) vehicleIds.push(formatted);
  }

  // 5. Tank IDs
  const tankIds: string[] = [];
  const tankRegex = /\b(?:tank|t)[\s\-]?(\d{1,3})\b/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tankRegex.exec(q)) !== null) {
    const id = tm[1];
    if (!tankIds.includes(id)) tankIds.push(id);
  }

  // 6. Staff RC Number & Fuzzy Staff Match
  const rcMatch = q.match(/\b(A-\d{3,5})\b/i);
  const rcNumber = rcMatch ? rcMatch[1].toUpperCase() : null;
  let staffMatch: StaffMember | null = null;
  if (ctx.staff && ctx.staff.length > 0) {
    if (rcNumber) {
      const compactRc = compactCode(rcNumber);
      staffMatch = ctx.staff.find(s => compactCode(s.employeeId) === compactRc) || null;
    }
    if (!staffMatch) {
      // Exact full name match first
      staffMatch = ctx.staff.find(s => s.name && ql.includes(s.name.toLowerCase()) && s.name.length >= 4) || null;
    }
    if (!staffMatch && /\b(who is|find staff|search staff|lookup|contact|email|phone|employee|operator|officer)\b/i.test(q)) {
      // Fuzzy token match on staff names (avoid matching tiny generic words)
      const qWords = normalizeText(q).split(/[^a-z]+/).filter(w => w.length >= 4 && !STOP_WORDS.has(w) && !['staff', 'find', 'search', 'lookup', 'operator', 'officer', 'employee', 'contact', 'email', 'phone', 'duty', 'shift', 'today', 'who'].includes(w));
      let bestDist = 2;
      for (const s of ctx.staff) {
        const sWords = normalizeText(s.name).split(/\s+/).filter(w => w.length >= 4);
        for (const qw of qWords) {
          for (const sw of sWords) {
            if (sw === qw) {
              staffMatch = s;
              bestDist = 0;
              break;
            }
            const d = damerauLevenshtein(qw, sw, 1);
            if (d < bestDist) {
              bestDist = d;
              staffMatch = s;
            }
          }
          if (bestDist === 0) break;
        }
        if (bestDist === 0) break;
      }
    }
  }

  // 7. Airlines (static map + dynamic live customers/schedules)
  const airlines: Array<{ key: string; name: string; code: string; prefix: string }> = [];
  const seenPrefixes = new Set<string>();
  const addAirline = (entry: { key: string; name: string; code: string; prefix: string }) => {
    if (!seenPrefixes.has(entry.prefix)) {
      seenPrefixes.add(entry.prefix);
      airlines.push(entry);
    }
  };

  for (const [k, info] of Object.entries(AIRLINE_MAP)) {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(q)) {
      // Guard against ambiguous 2-letter English words like "no" (Neos) or "de" (Condor)
      if ((k === 'no' || k === 'de' || k === 'ai') && !q.includes(k.toUpperCase())) continue;
      addAirline({ key: k, ...info });
    }
  }

  // Dynamic match against finance customers / live airlines if query mentions them
  const dynamicNames = new Set<string>();
  (ctx.financeCustomers || []).forEach(c => {
    if (c?.name && c.name.length >= 4) dynamicNames.add(String(c.name));
  });
  (ctx.internationalSchedules || []).forEach(s => {
    if (s?.airlineName && s.airlineName.length >= 4) dynamicNames.add(String(s.airlineName));
  });
  dynamicNames.forEach(name => {
    const nl = name.toLowerCase().trim();
    if (nl.length >= 5 && ql.includes(nl) && !airlines.some(a => a.name.toLowerCase() === nl)) {
      const prefix = nl.slice(0, 2).toUpperCase();
      addAirline({ key: nl, name, code: prefix, prefix });
    }
  });

  // 8. Stand / Pit number
  const standMatch = q.match(/\b(?:stand|bay|gate|pit)\s*#?\s*([A-Za-z]?\d{1,3}[A-Za-z]?)\b/i);
  const standNumber = standMatch ? standMatch[1].toUpperCase() : null;

  // 9. Fuel product & Station
  let fuelProduct: ExtractedEntities['fuelProduct'] = null;
  if (/\bdiesel|mgo\b/i.test(q)) fuelProduct = 'Diesel';
  else if (/\bpetrol|gasoline\b/i.test(q)) fuelProduct = 'Petrol';
  else if (/\bjet[\s\-]?a[\s\-]?1|avtur|aviation fuel\b/i.test(q)) fuelProduct = 'Jet A-1';

  let station: ExtractedEntities['station'] = null;
  if (/\blfs|landside\b/i.test(q)) station = 'LFS';
  else if (/\bafs|airside\b/i.test(q)) station = 'AFS';

  // 10. Ranking dimension
  let rankingDimension: ExtractedEntities['rankingDimension'] = null;
  if (/\b(airline|airlines|carrier|carriers|customer|customers)\b/i.test(q)) rankingDimension = 'airlines';
  else if (/\b(equipment|refueller|refueler|vehicle|dispenser|bowser|truck)s?\b/i.test(q)) rankingDimension = 'equipment';
  else if (/\b(operator|operators|officer|officers|staff|crew)\b/i.test(q)) rankingDimension = 'operators';
  else if (/\b(aircraft|fleet type|plane)\b/i.test(q)) rankingDimension = 'aircraft';
  else if (/\b(flight|flights|route|routes)\b/i.test(q)) rankingDimension = 'flights';

  // 11. Dual comparison date ranges
  const dualDateRanges = parseComparisonDateRanges(q);

  // 12. Intent cue flags
  const isForecastAsk = /\b(forecast|predict|runway|days\s+left|days\s+of\s+cover|run\s+out|deplet|projection|projected|burn\s+rate|next\s+shipment)\b/i.test(q);
  const isAnomalyAsk = /\b(anomal|outlier|unusual|abnormal|weird|suspicious|spike|irregular|z[\s\-]?score)\b/i.test(q);
  const isTicketLookupAsk = Boolean(ticketNumber || aircraftRegs.length > 0 || (standNumber && /\b(refuel|fuel|log|flight|which|what|show)\b/i.test(q)));

  return {
    flightCodes,
    airlines,
    aircraftRegs,
    ticketNumber,
    vehicleIds,
    tankIds,
    rcNumber,
    staffMatch,
    standNumber,
    fuelProduct,
    station,
    rankingDimension,
    dualDateRanges,
    isForecastAsk,
    isAnomalyAsk,
    isTicketLookupAsk,
  };
}

// ── Hybrid ML Intent Classifier ─────────────────────────────────────────────

const ALL_INTENTS: MLQueryIntent[] = [
  'FLIGHT_UPLIFT',
  'AIRLINE_ANALYTICS',
  'SALES_CONSUMPTION',
  'TOP_RANKING',
  'PERIOD_COMPARISON',
  'ANOMALY_DETECTION',
  'FORECAST_RUNWAY',
  'TANK_STATUS',
  'EQUIPMENT_STATUS_STATS',
  'BRIDGING_STATS',
  'FILLING_STATION_STATS',
  'MARINE_SEAPLANE_STATS',
  'STAFF_LOOKUP_WORKLOAD',
  'DELAY_ANALYSIS',
  'QC_COMPLIANCE',
  'TICKET_LOG_LOOKUP',
  'FINANCE_OVERVIEW',
  'OPERATIONAL_BRIEFING_ALERTS',
  'GENERAL',
];

export function classifyQueryML(query: string, entities?: ExtractedEntities): IntentClassificationResult {
  const model = getModel();
  const feats = extractFeatures(query);

  const tf = new Map<string, number>();
  for (const f of feats) tf.set(f, (tf.get(f) || 0) + 1);
  const qVec: SparseVector = new Map();
  tf.forEach((count, f) => {
    const w = model.idf.get(f);
    if (w !== undefined) {
      qVec.set(f, (1 + Math.log(count)) * w);
    }
  });
  const qNorm = computeNorm(qVec);

  const rawScores: Record<MLQueryIntent, number> = {} as Record<MLQueryIntent, number>;
  ALL_INTENTS.forEach(i => { rawScores[i] = 0; });

  // 1. Centroid cosine similarity
  model.centroids.forEach((centroid, intent) => {
    const sim = cosineSim(qVec, qNorm, centroid.vec, centroid.norm);
    rawScores[intent] += sim * 0.55;
  });

  // 2. Top-k nearest neighbor similarity (k = 5)
  const nnSims: Array<{ intent: Exclude<MLQueryIntent, 'GENERAL'>; sim: number }> = [];
  for (const doc of model.docs) {
    const sim = cosineSim(qVec, qNorm, doc.vec, doc.norm);
    if (sim > 0.05) nnSims.push({ intent: doc.intent, sim });
  }
  nnSims.sort((a, b) => b.sim - a.sim);
  const topK = nnSims.slice(0, 5);
  const kWeights = [1.0, 0.72, 0.52, 0.36, 0.24];
  topK.forEach((hit, idx) => {
    rawScores[hit.intent] += hit.sim * (kWeights[idx] ?? 0.2) * 0.45;
  });

  // 3. Structural entity priors (calibrated additive boosts)
  if (entities) {
    const ql = query.toLowerCase();
    if (entities.ticketNumber || entities.aircraftRegs.length > 0) {
      rawScores.TICKET_LOG_LOOKUP += 0.65;
    }
    if (entities.standNumber && !entities.flightCodes.length) {
      rawScores.TICKET_LOG_LOOKUP += 0.45;
    }
    if (entities.rcNumber || entities.staffMatch) {
      rawScores.STAFF_LOOKUP_WORKLOAD += 0.55;
    }
    if (entities.flightCodes.length > 0 && !entities.isAnomalyAsk && !entities.dualDateRanges && !/\b(compare|vs|versus)\b/i.test(ql)) {
      rawScores.FLIGHT_UPLIFT += 0.48;
    }
    if (entities.flightCodes.length >= 2 && /\b(compare|vs|versus)\b/i.test(ql)) {
      rawScores.PERIOD_COMPARISON += 0.55;
    }
    if (entities.dualDateRanges || /\b(compare|versus|\bvs\b|month over month|week over week|yoy)\b/i.test(ql)) {
      rawScores.PERIOD_COMPARISON += 0.45;
    }
    if (entities.isAnomalyAsk) {
      rawScores.ANOMALY_DETECTION += 0.7;
    }
    if (entities.isForecastAsk && !entities.flightCodes.length) {
      rawScores.FORECAST_RUNWAY += 0.62;
    }
    if (entities.airlines.length > 0 && entities.flightCodes.length === 0) {
      if (/\b(balance|credit|advance|billing|payment|finance|mvr|usd)\b/i.test(ql)) {
        rawScores.FINANCE_OVERVIEW += 0.65;
      } else if (/\b(delay|late|aocc)\b/i.test(ql)) {
        rawScores.DELAY_ANALYSIS += 0.55;
      } else if (!entities.dualDateRanges) {
        rawScores.AIRLINE_ANALYTICS += 0.48;
      }
    }
    if (entities.vehicleIds.length > 0 && !/\b(bridging|loading|load|replenish)\b/i.test(ql) && !/\b(qc|om-001|o-003|sample|defect|check)\b/i.test(ql)) {
      rawScores.EQUIPMENT_STATUS_STATS += 0.52;
    }
    if (entities.tankIds.length > 0 && !/\b(bridging|loading|transfer|runway|days left)\b/i.test(ql)) {
      rawScores.TANK_STATUS += 0.52;
    }
    if (entities.station || (entities.fuelProduct && entities.fuelProduct !== 'Jet A-1' && !/\btank|level|storage\b/i.test(ql))) {
      rawScores.FILLING_STATION_STATS += 0.48;
    }
    if (/\b(qc|om-001|o-003|o-003-i|conductivity|sediment|sampling|jig)\b/i.test(ql)) {
      rawScores.QC_COMPLIANCE += 0.6;
    }
    if (/\b(delay|aocc|dispute|late fuel)\b/i.test(ql)) {
      rawScores.DELAY_ANALYSIS += 0.5;
    }
    if (/\b(bridging|refueler loading|refueller loading|tank to refueler)\b/i.test(ql)) {
      rawScores.BRIDGING_STATS += 0.52;
    }
    if (/\b(seaplane|tma|dhc-6|marine loading|barge|local sales|vessel)\b/i.test(ql) && !/\b(shipment|tanker discharge|runway)\b/i.test(ql)) {
      rawScores.MARINE_SEAPLANE_STATS += 0.48;
    }
    if (/\b(top|busiest|highest|most fuel|ranking|leaderboard|biggest)\b/i.test(ql)) {
      rawScores.TOP_RANKING += 0.52;
    }
    if (/\b(balance|credit|advance|prepayment|billing|finance|5[\s\-]?day)\b/i.test(ql)) {
      rawScores.FINANCE_OVERVIEW += 0.5;
    }
    if (/\b(briefing|vvip|on duty|roster|attendee|active alert|critical alert|urgent warning|happening right now)\b/i.test(ql)) {
      if (/\b(on duty|roster|attendee|who is on)\b/i.test(ql)) {
        rawScores.STAFF_LOOKUP_WORKLOAD += 0.42;
      } else {
        rawScores.OPERATIONAL_BRIEFING_ALERTS += 0.48;
      }
    }
  }

  // 4. Temperature-scaled Softmax calibration
  const temperature = 0.22;
  const candidateIntents = ALL_INTENTS.filter(i => i !== 'GENERAL');
  const maxRaw = Math.max(...candidateIntents.map(i => rawScores[i]));

  if (maxRaw < 0.14) {
    return {
      intent: 'GENERAL',
      confidence: 0,
      runnerUpIntent: 'GENERAL',
      runnerUpConfidence: 0,
      scores: rawScores,
    };
  }

  let expSum = 0;
  const probs: Record<MLQueryIntent, number> = {} as Record<MLQueryIntent, number>;
  probs.GENERAL = 0;
  for (const intent of candidateIntents) {
    const e = Math.exp((rawScores[intent] - maxRaw) / temperature);
    probs[intent] = e;
    expSum += e;
  }
  const ranked = candidateIntents
    .map(intent => {
      probs[intent] = probs[intent] / (expSum || 1);
      return { intent, prob: probs[intent], raw: rawScores[intent] };
    })
    .sort((a, b) => b.prob - a.prob);

  return {
    intent: ranked[0].intent,
    confidence: Math.round(ranked[0].prob * 1000) / 1000,
    runnerUpIntent: ranked[1]?.intent || 'GENERAL',
    runnerUpConfidence: Math.round((ranked[1]?.prob || 0) * 1000) / 1000,
    scores: probs,
  };
}
