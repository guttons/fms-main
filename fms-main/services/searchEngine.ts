/**
 * searchEngine.ts — Unified Industry-Standard Hybrid Search Engine
 *
 * Provides:
 *  - Okapi BM25 ranking with configurable per-field weights
 *  - Bounded Damerau-Levenshtein typo-tolerant fuzzy matching
 *  - Character trigram (Dice/Jaccard) similarity
 *  - Acronym subsequence matching (e.g. "es" -> "Equipment Status")
 *  - Aviation & MACL FMS domain synonym expansion
 *  - Safe substring highlight segment builder
 *  - Gmail/Linear-style structured archive query DSL parser
 *    (`field:value`, `"quoted phrase"`, `-negation`, `vol:>30000`, `vol:10000..40000`, smart dates like `13-dec`, `13-dec-25`, `dec 2025`, `2025-12-13`)
 *  - Full all-column archive record matcher for Flight, Seaplane, Marine, Filling Station, Bridging, Totalizer & Shipments tabs
 */

// ── Text Normalization & Tokenization ───────────────────────────────────────

export function normalizeText(s: string | null | undefined): string {
  if (!s) return '';
  return String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function compactCode(s: string | null | undefined): string {
  if (!s) return '';
  return normalizeText(s).replace(/[\s\-_/.:]+/g, '');
}

export function tokenize(s: string | null | undefined): string[] {
  const norm = normalizeText(s);
  if (!norm) return [];
  return norm
    .split(/[^a-z0-9]+/i)
    .map(t => t.trim())
    .filter(t => t.length > 0);
}

// ── Domain Synonym Map ──────────────────────────────────────────────────────

export const DOMAIN_SYNONYMS: Record<string, string[]> = {
  // Fleet & Equipment
  equip: ['equipment', 'refueller', 'refueler', 'dispenser', 'bowser', 'truck', 'vehicle', 'fleet', 'hydrant', 'rf', 'hd', 'dt'],
  equipment: ['equip', 'refueller', 'refueler', 'dispenser', 'bowser', 'truck', 'vehicle', 'fleet', 'hydrant'],
  truck: ['equipment', 'refueller', 'refueler', 'bowser', 'vehicle', 'dt', 'rf'],
  bowser: ['refueller', 'refueler', 'equipment', 'truck', 'rf'],
  vehicle: ['equipment', 'refueller', 'refueler', 'dispenser', 'truck', 'fleet'],
  fleet: ['equipment', 'refueller', 'refueler', 'dispenser', 'vehicle', 'truck'],
  refueler: ['refueller', 'rf', 'bowser', 'equipment'],
  refueller: ['refueler', 'rf', 'bowser', 'equipment'],
  dispenser: ['hd', 'hydrant', 'equipment'],
  hydrant: ['hd', 'dispenser', 'pit'],
  // Storage & Stock
  tank: ['storage', 'stock', 'inventory', 'ullage', 'depot', 'bulk'],
  storage: ['tank', 'stock', 'inventory', 'depot', 'bulk'],
  stock: ['tank', 'storage', 'inventory', 'ullage', 'reconciliation'],
  inventory: ['tank', 'storage', 'stock', 'reconciliation'],
  ullage: ['tank', 'stock', 'capacity'],
  // Personnel
  staff: ['crew', 'personnel', 'operator', 'officer', 'employee', 'rc', 'supervisor', 'tracker', 'manager'],
  crew: ['staff', 'personnel', 'operator', 'officer', 'team'],
  personnel: ['staff', 'crew', 'operator', 'officer', 'employee'],
  operator: ['staff', 'crew', 'op', 'personnel'],
  officer: ['staff', 'crew', 'co', 'supervisor', 'personnel'],
  rc: ['employee', 'staff', 'id'],
  employee: ['staff', 'rc', 'personnel'],
  // Logs & Archive
  log: ['logs', 'archive', 'history', 'ticket', 'invoice', 'receipt', 'record', 'totalizer', 'audit'],
  logs: ['log', 'archive', 'history', 'ticket', 'invoice', 'record'],
  archive: ['log', 'logs', 'history', 'past', 'record', 'historical'],
  history: ['archive', 'log', 'logs', 'past', 'record'],
  ticket: ['invoice', 'delivery', 'mle', 'receipt', 'docket'],
  invoice: ['ticket', 'delivery', 'mle', 'receipt', 'billing'],
  receipt: ['ticket', 'invoice', 'delivery'],
  // Quality Control
  qc: ['quality', 'sample', 'sampling', 'water', 'sediment', 'density', 'om-001', 'o-003', 'inspection', 'jig'],
  quality: ['qc', 'sample', 'sampling', 'water', 'sediment', 'inspection'],
  sample: ['qc', 'sampling', 'drain', 'water', 'sediment'],
  water: ['qc', 'sample', 'cwd', 'drain'],
  sediment: ['qc', 'sample', 'drain'],
  // Delays
  delay: ['delays', 'late', 'aocc', 'code', 'dispute', 'reason'],
  late: ['delay', 'delays', 'aocc'],
  aocc: ['delay', 'delays', 'frt'],
  // Marine & Tankers
  ship: ['shipment', 'vessel', 'tanker', 'discharge', 'cargo', 'marine', 'barge'],
  shipment: ['ship', 'vessel', 'tanker', 'discharge', 'cargo'],
  vessel: ['ship', 'tanker', 'marine', 'barge', 'shipment'],
  tanker: ['ship', 'vessel', 'discharge', 'marine', 'cargo'],
  discharge: ['tanker', 'shipment', 'vessel', 'marine', 'receipt'],
  cargo: ['shipment', 'tanker', 'vessel'],
  // Filling Stations
  diesel: ['lfs', 'afs', 'station', 'filling', 'ground', 'dt', 'mgo'],
  petrol: ['lfs', 'afs', 'station', 'filling', 'ground'],
  lfs: ['landside', 'station', 'filling', 'diesel', 'petrol'],
  afs: ['airside', 'station', 'filling', 'diesel', 'petrol'],
  landside: ['lfs', 'station', 'filling'],
  airside: ['afs', 'station', 'filling'],
  station: ['lfs', 'afs', 'filling', 'diesel', 'petrol'],
  // Bridging
  bridging: ['loading', 'transfer', 'replenish', 'load'],
  loading: ['bridging', 'transfer', 'replenish'],
  transfer: ['bridging', 'loading', 'replenish'],
  replenish: ['bridging', 'loading', 'transfer'],
  // Finance
  finance: ['balance', 'credit', 'advance', 'billing', 'payment', 'prepayment', 'account', 'customer'],
  balance: ['finance', 'credit', 'advance', 'billing', 'account'],
  credit: ['finance', 'balance', 'billing'],
  advance: ['finance', 'balance', 'prepayment'],
  billing: ['finance', 'invoice', 'payment', 'balance'],
  payment: ['finance', 'billing', 'cash', 'credit'],
  // Seaplane
  seaplane: ['tma', 'dhc-6', 'dhc6', 'float', 'manta', '8q'],
  tma: ['seaplane', 'dhc-6', 'trans maldivian'],
  // Common IATA / Airline Aliases
  ek: ['emirates'],
  emirates: ['ek'],
  su: ['aeroflot'],
  aeroflot: ['su'],
  sq: ['singapore', 'singapore airlines'],
  singapore: ['sq'],
  qr: ['qatar', 'qatar airways'],
  qatar: ['qr'],
  ul: ['srilankan', 'sri lankan'],
  srilankan: ['ul'],
  ba: ['british', 'british airways'],
  british: ['ba'],
  q2: ['maldivian', 'ias', 'island aviation'],
  maldivian: ['q2', 'ias'],
  ias: ['maldivian', 'q2'],
  fz: ['flydubai'],
  flydubai: ['fz'],
  ey: ['etihad'],
  etihad: ['ey'],
  tk: ['turkish', 'turkish airlines'],
  turkish: ['tk'],
  '6e': ['indigo'],
  indigo: ['6e'],
  mh: ['malaysia', 'malaysia airlines'],
  ak: ['airasia'],
  gf: ['gulf air'],
  wy: ['oman air'],
  wk: ['edelweiss'],
  de: ['condor'],
  no: ['neos'],
  af: ['air france'],
  ai: ['air india'],
  lh: ['lufthansa'],
  dl: ['delta'],
  cx: ['cathay'],
  mu: ['china eastern'],
  sv: ['saudia'],
  vs: ['virgin'],
  az: ['ita'],
  be: ['flyme', 'villa'],
  vp: ['villa', 'flyme'],
};

export function expandSynonyms(token: string): string[] {
  const norm = normalizeText(token);
  if (!norm) return [];
  const direct = DOMAIN_SYNONYMS[norm];
  if (!direct) return [];
  return Array.from(new Set(direct.map(normalizeText))).filter(s => s !== norm);
}

// ── Fuzzy String Metrics ────────────────────────────────────────────────────

/**
 * Bounded Optimal String Alignment (Damerau-Levenshtein) distance with early exit.
 * Returns `maxDist + 1` if distance exceeds `maxDist`.
 */
export function damerauLevenshtein(a: string, b: string, maxDist = 2): number {
  const la = a.length;
  const lb = b.length;
  if (a === b) return 0;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb <= maxDist ? lb : maxDist + 1;
  if (lb === 0) return la <= maxDist ? la : maxDist + 1;

  const d: number[][] = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) d[i][0] = i;
  for (let j = 0; j <= lb; j++) d[0][j] = j;

  for (let i = 1; i <= la; i++) {
    let rowMin = maxDist + 1;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(
        d[i - 1][j] + 1,      // deletion
        d[i][j - 1] + 1,      // insertion
        d[i - 1][j - 1] + cost // substitution
      );
      if (
        i > 1 &&
        j > 1 &&
        ai === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, d[i - 2][j - 2] + 1); // transposition
      }
      d[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return d[la][lb];
}

function getTrigrams(s: string): Set<string> {
  const padded = `  ${s} `;
  const set = new Set<string>();
  for (let i = 0; i <= padded.length - 3; i++) {
    set.add(padded.slice(i, i + 3));
  }
  return set;
}

export function trigramSimilarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = getTrigrams(na);
  const tb = getTrigrams(nb);
  let intersection = 0;
  ta.forEach(g => {
    if (tb.has(g)) intersection++;
  });
  return (2 * intersection) / (ta.size + tb.size);
}

// ── Field Match Scoring ─────────────────────────────────────────────────────

export type FieldMatchType = 'exact' | 'prefix' | 'compact' | 'substring' | 'acronym' | 'fuzzy' | 'none';

export interface FieldMatchResult {
  score: number;
  matchType: FieldMatchType;
}

function isAcronymMatch(token: string, words: string[]): boolean {
  if (token.length < 2 || token.length > 6 || words.length < 2) return false;
  const initials = words.map(w => w[0]).join('');
  return initials.startsWith(token);
}

export function scoreFieldMatch(rawToken: string, rawFieldValue: string): FieldMatchResult {
  const token = normalizeText(rawToken);
  const field = normalizeText(rawFieldValue);
  if (!token || !field) return { score: 0, matchType: 'none' };

  if (field === token) {
    return { score: 10.0, matchType: 'exact' };
  }

  if (field.startsWith(token)) {
    const ratio = Math.min(1, token.length / Math.max(field.length, 1));
    return { score: 7.5 + ratio * 1.5, matchType: 'prefix' };
  }

  const cToken = compactCode(token);
  const cField = compactCode(field);
  if (cToken.length >= 2 && cField === cToken) {
    return { score: 9.2, matchType: 'compact' };
  }

  const words = tokenize(field);
  for (const w of words) {
    if (w === token) {
      return { score: 8.0, matchType: 'exact' };
    }
    if (w.startsWith(token)) {
      return { score: 6.2 + Math.min(1, token.length / Math.max(w.length, 1)), matchType: 'prefix' };
    }
  }

  if (cToken.length >= 2 && cField.includes(cToken)) {
    return { score: 5.5, matchType: 'compact' };
  }

  if (field.includes(token)) {
    return { score: 4.8, matchType: 'substring' };
  }

  if (isAcronymMatch(token, words)) {
    return { score: 4.2, matchType: 'acronym' };
  }

  // Typo-tolerant fuzzy matching on individual words & short field values
  const maxDist = token.length >= 7 ? 2 : token.length >= 4 ? 1 : 0;
  if (maxDist > 0) {
    let bestDist = maxDist + 1;
    // Compare against each word AND prefix slice of each word (for typing partial misspelled words)
    for (const w of words) {
      if (w.length < 3) continue;
      const dist = damerauLevenshtein(token, w, maxDist);
      if (dist < bestDist) bestDist = dist;
      if (w.length > token.length + 1) {
        const prefixSlice = w.slice(0, token.length);
        const pDist = damerauLevenshtein(token, prefixSlice, maxDist);
        if (pDist < bestDist) bestDist = pDist;
      }
      if (bestDist === 1 && maxDist === 1) break;
    }
    if (bestDist <= maxDist) {
      const score = bestDist === 1 ? 3.2 : 2.1;
      return { score, matchType: 'fuzzy' };
    }
    // Trigram fallback for longer phrases
    if (token.length >= 5) {
      const tri = trigramSimilarity(token, field);
      if (tri >= 0.48) {
        return { score: 2.0 + tri * 1.5, matchType: 'fuzzy' };
      }
    }
  }

  return { score: 0, matchType: 'none' };
}

// ── Highlighting Utility ────────────────────────────────────────────────────

export interface HighlightSegment {
  text: string;
  match: boolean;
}

/**
 * Splits `text` into matched / unmatched segments for safe React highlighting.
 * Uses case-insensitive substring matching (no unsafe dynamic RegExp).
 */
export function getHighlightSegments(
  text: string | null | undefined,
  queryTokens: string[]
): HighlightSegment[] {
  const source = text == null ? '' : String(text);
  if (!source) return [{ text: '', match: false }];

  const cleanTokens = Array.from(
    new Set(
      queryTokens
        .map(t => normalizeText(t).replace(/^["']|["']$/g, ''))
        .filter(t => t.length >= 2)
    )
  ).sort((a, b) => b.length - a.length);

  if (cleanTokens.length === 0) {
    return [{ text: source, match: false }];
  }

  const lower = source.toLowerCase();
  const ranges: Array<[number, number]> = [];

  for (const tok of cleanTokens) {
    let idx = 0;
    while (idx < lower.length) {
      const found = lower.indexOf(tok, idx);
      if (found === -1) break;
      ranges.push([found, found + tok.length]);
      idx = found + tok.length;
    }
  }

  if (ranges.length === 0) {
    return [{ text: source, match: false }];
  }

  // Merge overlapping/adjacent ranges
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    if (merged.length === 0 || s > merged[merged.length - 1][1]) {
      merged.push([s, e]);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
    }
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) {
      segments.push({ text: source.slice(cursor, s), match: false });
    }
    segments.push({ text: source.slice(s, e), match: true });
    cursor = e;
  }
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), match: false });
  }
  return segments;
}

// ── Okapi BM25 Hybrid Search Index ──────────────────────────────────────────

export interface BM25Document<T> {
  id: string;
  item: T;
  fields: Record<string, string | string[] | undefined | null>;
  boost?: number;
}

export interface BM25SearchResult<T> {
  item: T;
  score: number;
  matchedFields: string[];
  highlights: Record<string, Array<[number, number]>>;
}

export interface BM25SearchOptions {
  limit?: number;
  fieldWeights?: Record<string, number>;
  useSynonyms?: boolean;
  matchMode?: 'and' | 'or';
  k1?: number;
  b?: number;
}

interface IndexedDoc<T> {
  id: string;
  item: T;
  boost: number;
  rawFields: Record<string, string>;
  termFreqs: Map<string, number>;
  docLen: number;
}

function findHighlightRanges(raw: string, tokens: string[]): Array<[number, number]> {
  if (!raw || tokens.length === 0) return [];
  const lower = raw.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    let idx = 0;
    while (idx < lower.length) {
      const f = lower.indexOf(tok, idx);
      if (f === -1) break;
      ranges.push([f, f + tok.length]);
      idx = f + tok.length;
    }
  }
  if (ranges.length === 0) return [];
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    if (!merged.length || r[0] > merged[merged.length - 1][1]) merged.push([...r]);
    else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], r[1]);
  }
  return merged;
}

export class BM25SearchIndex<T> {
  private docs: IndexedDoc<T>[] = [];
  private df = new Map<string, number>();
  private avgdl = 1;

  clear(): void {
    this.docs = [];
    this.df.clear();
    this.avgdl = 1;
  }

  addDocuments(documents: BM25Document<T>[]): void {
    this.clear();
    let totalLen = 0;

    for (const doc of documents) {
      const rawFields: Record<string, string> = {};
      const termFreqs = new Map<string, number>();
      let docLen = 0;
      const seenInDoc = new Set<string>();

      for (const [field, val] of Object.entries(doc.fields)) {
        const joined = Array.isArray(val) ? val.filter(Boolean).join(' ') : (val || '');
        if (!joined) continue;
        rawFields[field] = String(joined);
        const tokens = tokenize(joined);
        for (const t of tokens) {
          termFreqs.set(t, (termFreqs.get(t) || 0) + 1);
          seenInDoc.add(t);
          docLen++;
        }
        // Also index compact form if code-like (e.g. "rf-04" -> "rf04")
        const c = compactCode(joined);
        if (c && c.length <= 24 && !termFreqs.has(c)) {
          termFreqs.set(c, 1);
          seenInDoc.add(c);
        }
      }

      seenInDoc.forEach(t => {
        this.df.set(t, (this.df.get(t) || 0) + 1);
      });

      totalLen += Math.max(1, docLen);
      this.docs.push({
        id: doc.id,
        item: doc.item,
        boost: doc.boost ?? 1,
        rawFields,
        termFreqs,
        docLen: Math.max(1, docLen),
      });
    }

    this.avgdl = this.docs.length > 0 ? totalLen / this.docs.length : 1;
  }

  search(query: string, options: BM25SearchOptions = {}): BM25SearchResult<T>[] {
    const {
      limit = 25,
      fieldWeights = {},
      useSynonyms = true,
      matchMode = 'and',
      k1 = 1.4,
      b = 0.65,
    } = options;

    const queryTokens = tokenize(query);
    if (queryTokens.length === 0 || this.docs.length === 0) return [];

    const N = this.docs.length;
    const results: BM25SearchResult<T>[] = [];

    for (const doc of this.docs) {
      let totalScore = 0;
      let matchedTokenCount = 0;
      const matchedFieldsSet = new Set<string>();
      const highlights: Record<string, Array<[number, number]>> = {};

      for (const qTok of queryTokens) {
        const synonyms = useSynonyms ? expandSynonyms(qTok) : [];
        let bestTokenScore = 0;

        // 1. Exact BM25 IDF/TF bonus
        const tf = doc.termFreqs.get(qTok) || 0;
        if (tf > 0) {
          const docFreq = this.df.get(qTok) || 0;
          const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
          const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.docLen / this.avgdl))));
          bestTokenScore += bm25 * 2.2;
        }

        // 2. Direct field-level match (exact / prefix / compact / substring / acronym / fuzzy)
        let fieldBest = 0;
        for (const [field, rawVal] of Object.entries(doc.rawFields)) {
          const weight = fieldWeights[field] ?? 1.0;
          const m = scoreFieldMatch(qTok, rawVal);
          if (m.score > 0) {
            const weighted = m.score * weight;
            if (weighted > fieldBest) fieldBest = weighted;
            matchedFieldsSet.add(field);
            const ranges = findHighlightRanges(rawVal, [qTok]);
            if (ranges.length > 0) {
              highlights[field] = [...(highlights[field] || []), ...ranges];
            }
          }
        }
        bestTokenScore += fieldBest;

        // 3. Domain synonym expansion (at 0.6x weight so direct hits always rank higher)
        if (bestTokenScore === 0 && synonyms.length > 0) {
          let synBest = 0;
          for (const syn of synonyms) {
            for (const [field, rawVal] of Object.entries(doc.rawFields)) {
              const weight = fieldWeights[field] ?? 1.0;
              const m = scoreFieldMatch(syn, rawVal);
              if (m.score > 0 && m.matchType !== 'fuzzy') {
                const weighted = m.score * weight * 0.6;
                if (weighted > synBest) {
                  synBest = weighted;
                  matchedFieldsSet.add(field);
                }
              }
            }
          }
          bestTokenScore += synBest;
        }

        if (bestTokenScore > 0) {
          matchedTokenCount++;
          totalScore += bestTokenScore;
        }
      }

      if (matchMode === 'and' && matchedTokenCount < queryTokens.length) {
        // Also allow compact full-query match (e.g., query "EK 652" vs field "EK652")
        const compactQ = compactCode(query);
        let compactHit = false;
        if (compactQ.length >= 3) {
          for (const [field, rawVal] of Object.entries(doc.rawFields)) {
            if (compactCode(rawVal).includes(compactQ)) {
              compactHit = true;
              const weight = fieldWeights[field] ?? 1.0;
              totalScore = Math.max(totalScore, 8.5 * weight);
              matchedFieldsSet.add(field);
            }
          }
        }
        if (!compactHit) continue;
      }

      if (totalScore > 0) {
        results.push({
          item: doc.item,
          score: totalScore * doc.boost,
          matchedFields: Array.from(matchedFieldsSet),
          highlights,
        });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }
}

// ── Smart Date Token Parser ─────────────────────────────────────────────────

const MONTH_INDEX: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const MONTH_SHORT = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function normalizeYear(rawYear: string): number {
  const n = parseInt(rawYear, 10);
  if (rawYear.length === 2) return n >= 70 ? 1900 + n : 2000 + n;
  return n;
}

function lastDayOfMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function isValidDayMonth(day: number, month: number, year = 2024): boolean {
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= lastDayOfMonth(year, month);
}

export interface ParsedDateToken {
  raw: string;
  isoDate?: string;
  startDate?: string;
  endDate?: string;
  month?: number; // 1..12
  day?: number;   // 1..31
  year?: number;  // 4-digit year if explicitly provided
  candidateDates?: string[]; // e.g., for yearless "13-dec" -> ["2026-12-13", "2025-12-13"]
  label: string;
}

/**
 * Parses natural & archive date tokens:
 *  - YYYY-MM-DD
 *  - DD-MMM-YY / DD-MMM-YYYY / DD MMM YY / DD MMM YYYY
 *  - DD-MMM / MMM-DD / DD MMM / MMM DD (matches day+month across any year, with candidateDates for fallback)
 *  - DD/MM/YYYY / DD/MM/YY
 *  - MMM-YYYY / MMM-YY / MMMM YYYY / standalone month name
 *  - today / yesterday
 */
export function parseDateToken(rawToken: string, referenceDateIso?: string): ParsedDateToken | null {
  const clean = normalizeText(rawToken).replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const refIso = referenceDateIso && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateIso)
    ? referenceDateIso
    : new Date().toISOString().slice(0, 10);
  const [refYear, refMonth, refDay] = refIso.split('-').map(Number);

  if (clean === 'today') {
    return { raw: rawToken, isoDate: refIso, startDate: refIso, endDate: refIso, year: refYear, month: refMonth, day: refDay, label: `Today (${refIso})` };
  }
  if (clean === 'yesterday') {
    const dt = new Date(Date.UTC(refYear, refMonth - 1, refDay - 1));
    const iso = dt.toISOString().slice(0, 10);
    const [y, m, d] = iso.split('-').map(Number);
    return { raw: rawToken, isoDate: iso, startDate: iso, endDate: iso, year: y, month: m, day: d, label: `Yesterday (${iso})` };
  }

  // 1. YYYY-MM-DD
  let m = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const d = parseInt(m[3], 10);
    if (isValidDayMonth(d, mo, y)) {
      const iso = `${y}-${pad2(mo)}-${pad2(d)}`;
      return { raw: rawToken, isoDate: iso, startDate: iso, endDate: iso, year: y, month: mo, day: d, label: `${pad2(d)}-${MONTH_SHORT[mo]}-${String(y).slice(-2)}` };
    }
  }

  // 2. DD/MM/YYYY or DD/MM/YY
  m = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m) {
    const d = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const y = normalizeYear(m[3]);
    if (isValidDayMonth(d, mo, y)) {
      const iso = `${y}-${pad2(mo)}-${pad2(d)}`;
      return { raw: rawToken, isoDate: iso, startDate: iso, endDate: iso, year: y, month: mo, day: d, label: `${pad2(d)}-${MONTH_SHORT[mo]}-${String(y).slice(-2)}` };
    }
  }

  const monthPat = Object.keys(MONTH_INDEX).sort((a, b) => b.length - a.length).join('|');

  // 3. DD-MMM-YY or DD-MMM-YYYY (also space/slash separated)
  m = clean.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[-\\s/](${monthPat})[-\\s/](\\d{2}|\\d{4})$`, 'i'));
  if (m) {
    const d = parseInt(m[1], 10);
    const mo = MONTH_INDEX[m[2].toLowerCase()];
    const y = normalizeYear(m[3]);
    if (mo && isValidDayMonth(d, mo, y)) {
      const iso = `${y}-${pad2(mo)}-${pad2(d)}`;
      return { raw: rawToken, isoDate: iso, startDate: iso, endDate: iso, year: y, month: mo, day: d, label: `${pad2(d)}-${MONTH_SHORT[mo]}-${String(y).slice(-2)}` };
    }
  }

  // 4. MMM-DD-YYYY / MMM DD YYYY
  m = clean.match(new RegExp(`^(${monthPat})[-\\s/](\\d{1,2})(?:st|nd|rd|th)?[-\\s/](\\d{2}|\\d{4})$`, 'i'));
  if (m) {
    const mo = MONTH_INDEX[m[1].toLowerCase()];
    const d = parseInt(m[2], 10);
    const y = normalizeYear(m[3]);
    if (mo && isValidDayMonth(d, mo, y)) {
      const iso = `${y}-${pad2(mo)}-${pad2(d)}`;
      return { raw: rawToken, isoDate: iso, startDate: iso, endDate: iso, year: y, month: mo, day: d, label: `${pad2(d)}-${MONTH_SHORT[mo]}-${String(y).slice(-2)}` };
    }
  }

  // 5. DD-MMM or DD MMM (year omitted -> match day+month across any year)
  m = clean.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[-\\s/](${monthPat})$`, 'i'));
  if (m) {
    const d = parseInt(m[1], 10);
    const mo = MONTH_INDEX[m[2].toLowerCase()];
    if (mo && isValidDayMonth(d, mo)) {
      const candidates = [
        `${refYear}-${pad2(mo)}-${pad2(d)}`,
        `${refYear - 1}-${pad2(mo)}-${pad2(d)}`,
        `${refYear - 2}-${pad2(mo)}-${pad2(d)}`,
      ];
      return { raw: rawToken, month: mo, day: d, candidateDates: candidates, label: `${pad2(d)}-${MONTH_SHORT[mo]}` };
    }
  }

  // 6. MMM-DD or MMM DD (year omitted)
  m = clean.match(new RegExp(`^(${monthPat})[-\\s/](\\d{1,2})(?:st|nd|rd|th)?$`, 'i'));
  if (m) {
    const mo = MONTH_INDEX[m[1].toLowerCase()];
    const d = parseInt(m[2], 10);
    if (mo && isValidDayMonth(d, mo)) {
      const candidates = [
        `${refYear}-${pad2(mo)}-${pad2(d)}`,
        `${refYear - 1}-${pad2(mo)}-${pad2(d)}`,
        `${refYear - 2}-${pad2(mo)}-${pad2(d)}`,
      ];
      return { raw: rawToken, month: mo, day: d, candidateDates: candidates, label: `${pad2(d)}-${MONTH_SHORT[mo]}` };
    }
  }

  // 7. MMM-YYYY / MMM-YY / MMMM YYYY
  m = clean.match(new RegExp(`^(${monthPat})[-\\s/](\\d{2}|\\d{4})$`, 'i'));
  if (m) {
    const mo = MONTH_INDEX[m[1].toLowerCase()];
    const y = normalizeYear(m[2]);
    if (mo && y >= 2000 && y <= 2100) {
      const startDate = `${y}-${pad2(mo)}-01`;
      const endDate = `${y}-${pad2(mo)}-${pad2(lastDayOfMonth(y, mo))}`;
      return { raw: rawToken, startDate, endDate, year: y, month: mo, label: `${MONTH_SHORT[mo]} ${y}` };
    }
  }

  // 8. Standalone month name (only full names or 3-letter month tokens like "dec", "nov", "jan", avoiding "may" ambiguity? still safe in archive)
  if (clean in MONTH_INDEX && (clean.length >= 4 || ['jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].includes(clean))) {
    const mo = MONTH_INDEX[clean];
    return { raw: rawToken, month: mo, label: MONTH_LONG[mo] };
  }

  return null;
}

/**
 * Generates all human/archive date string variants for an ISO date string (YYYY-MM-DD or timestamp).
 */
export function getDateFormatVariants(rawDate?: string | null): string[] {
  if (!rawDate) return [];
  const str = String(rawDate).trim();
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return [str.toLowerCase()];
  const yFull = match[1];
  const yShort = yFull.slice(-2);
  const mo = parseInt(match[2], 10);
  const d = parseInt(match[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return [str.toLowerCase()];

  const dd = pad2(d);
  const mm = pad2(mo);
  const mShort = MONTH_SHORT[mo].toLowerCase();
  const mLong = MONTH_LONG[mo].toLowerCase();
  return [
    `${yFull}-${mm}-${dd}`,
    `${dd}-${mShort}-${yShort}`,
    `${dd}-${mShort}-${yFull}`,
    `${dd}-${mShort}`,
    `${d}-${mShort}`,
    `${dd} ${mShort} ${yShort}`,
    `${dd} ${mShort} ${yFull}`,
    `${dd} ${mShort}`,
    `${d} ${mShort}`,
    `${mShort}-${dd}`,
    `${mShort} ${dd}`,
    `${mShort}-${yFull}`,
    `${mShort}-${yShort}`,
    `${mShort} ${yFull}`,
    `${dd} ${mLong} ${yFull}`,
    `${mLong} ${yFull}`,
    mLong,
    `${dd}/${mm}/${yFull}`,
    `${dd}/${mm}/${yShort}`,
    `${dd}-${mm}-${yFull}`,
    `${d}/${mo}/${yFull}`,
  ];
}

// ── Structured Archive Query DSL Parser ─────────────────────────────────────

const FIELD_ALIAS_MAP: Record<string, string> = {
  flight: 'flight',
  flt: 'flight',
  fl: 'flight',
  no: 'flight',
  airline: 'airline',
  air: 'airline',
  cust: 'airline',
  customer: 'airline',
  co: 'airline',
  carrier: 'airline',
  reg: 'reg',
  tail: 'reg',
  acreg: 'reg',
  type: 'type',
  ac: 'type',
  aircraft: 'type',
  eq: 'eq',
  equip: 'eq',
  equipment: 'eq',
  rf: 'eq',
  hd: 'eq',
  veh: 'eq',
  vehicle: 'eq',
  pump: 'eq',
  stand: 'stand',
  bay: 'stand',
  gate: 'stand',
  pit: 'pit',
  ticket: 'ticket',
  tkt: 'ticket',
  inv: 'ticket',
  invoice: 'ticket',
  del: 'ticket',
  delivery: 'ticket',
  operator: 'operator',
  op: 'operator',
  officer: 'officer',
  off: 'officer',
  sup: 'officer',
  supervisor: 'officer',
  cat: 'cat',
  category: 'cat',
  intdom: 'cat',
  station: 'station',
  stn: 'station',
  fuel: 'fuel',
  prod: 'fuel',
  product: 'fuel',
  tank: 'tank',
  source: 'tank',
  status: 'status',
  vessel: 'vessel',
  ship: 'vessel',
  shipment: 'shipment',
  route: 'route',
  dest: 'route',
  destination: 'route',
  pay: 'payment',
  payment: 'payment',
  remark: 'remarks',
  remarks: 'remarks',
  note: 'remarks',
  notes: 'remarks',
  signer: 'signer',
  date: 'date',
  dt: 'date',
  on: 'date',
  vol: 'vol',
  volume: 'vol',
  ltr: 'vol',
  liters: 'vol',
  qty: 'vol',
};

export interface QueryChip {
  id: string;
  label: string;
  rawToken: string;
  kind: 'date' | 'field' | 'volume' | 'negate' | 'text';
}

export interface ParsedArchiveQuery {
  raw: string;
  freeTokens: string[];
  quotedPhrases: string[];
  negatedTokens: string[];
  fieldFilters: Record<string, string[]>;
  dateTokens: ParsedDateToken[];
  volumeMin?: number;
  volumeMax?: number;
  extractedStartDate?: string;
  extractedEndDate?: string;
  extractedCategory?: 'INT' | 'DOM' | 'VOID' | 'SEA';
  extractedEquipment?: string;
  hasStructuredSyntax: boolean;
  chips: QueryChip[];
}

function parseVolumeCondition(val: string): { min?: number; max?: number; ok: boolean } {
  const s = val.replace(/[,l]/gi, '').trim();
  const rangeMatch = s.match(/^(\d+(?:\.\d+)?)\s*\.\.\s*(\d+(?:\.\d+)?)$/);
  if (rangeMatch) {
    return { min: parseFloat(rangeMatch[1]), max: parseFloat(rangeMatch[2]), ok: true };
  }
  const cmpMatch = s.match(/^(>=|<=|>|<|=)?\s*(\d+(?:\.\d+)?)$/);
  if (cmpMatch) {
    const op = cmpMatch[1] || '=';
    const num = parseFloat(cmpMatch[2]);
    if (op === '>' || op === '>=') return { min: op === '>' ? num + 0.0001 : num, ok: true };
    if (op === '<' || op === '<=') return { max: op === '<' ? num - 0.0001 : num, ok: true };
    return { min: num, max: num, ok: true };
  }
  return { ok: false };
}

/**
 * Splits query string preserving quoted phrases and `key:"quoted value"` pairs.
 */
function splitQuerySegments(raw: string): string[] {
  const parts: string[] = [];
  const regex = /(-?[a-z]+:"[^"]+"|"[^"]+"|\S+)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    parts.push(match[1]);
  }
  return parts;
}

export function parseArchiveQuery(raw: string, referenceDateIso?: string): ParsedArchiveQuery {
  const result: ParsedArchiveQuery = {
    raw: raw || '',
    freeTokens: [],
    quotedPhrases: [],
    negatedTokens: [],
    fieldFilters: {},
    dateTokens: [],
    hasStructuredSyntax: false,
    chips: [],
  };

  if (!raw || !raw.trim()) return result;

  const segments = splitQuerySegments(raw.trim());
  let chipIdx = 0;
  const addChip = (label: string, rawToken: string, kind: QueryChip['kind']) => {
    result.chips.push({ id: `chip-${chipIdx++}`, label, rawToken, kind });
  };

  // Pre-pass: join adjacent date word pairs like ["13", "dec"] or ["13", "dec", "2025"] or ["dec", "2025"]
  let i = 0;
  while (i < segments.length) {
    const seg = segments[i];

    // Check 3-token date e.g. "13 dec 2025"
    if (i + 2 < segments.length && !seg.includes(':') && !seg.startsWith('"') && !seg.startsWith('-')) {
      const triple = `${seg} ${segments[i + 1]} ${segments[i + 2]}`;
      const dt3 = parseDateToken(triple, referenceDateIso);
      if (dt3) {
        result.dateTokens.push(dt3);
        result.hasStructuredSyntax = true;
        addChip(`Date: ${dt3.label}`, triple, 'date');
        if (dt3.startDate && dt3.endDate) {
          result.extractedStartDate = result.extractedStartDate
            ? (dt3.startDate < result.extractedStartDate ? dt3.startDate : result.extractedStartDate)
            : dt3.startDate;
          result.extractedEndDate = result.extractedEndDate
            ? (dt3.endDate > result.extractedEndDate ? dt3.endDate : result.extractedEndDate)
            : dt3.endDate;
        }
        i += 3;
        continue;
      }
    }

    // Check 2-token date e.g. "13 dec" or "dec 2025"
    if (i + 1 < segments.length && !seg.includes(':') && !seg.startsWith('"') && !seg.startsWith('-')) {
      const pair = `${seg} ${segments[i + 1]}`;
      const dt2 = parseDateToken(pair, referenceDateIso);
      if (dt2 && (dt2.day !== undefined || dt2.year !== undefined)) {
        result.dateTokens.push(dt2);
        result.hasStructuredSyntax = true;
        addChip(`Date: ${dt2.label}`, pair, 'date');
        if (dt2.startDate && dt2.endDate) {
          result.extractedStartDate = result.extractedStartDate
            ? (dt2.startDate < result.extractedStartDate ? dt2.startDate : result.extractedStartDate)
            : dt2.startDate;
          result.extractedEndDate = result.extractedEndDate
            ? (dt2.endDate > result.extractedEndDate ? dt2.endDate : result.extractedEndDate)
            : dt2.endDate;
        }
        i += 2;
        continue;
      }
    }

    // Quoted phrase: "emirates airline"
    if (seg.startsWith('"') && seg.endsWith('"') && seg.length > 2) {
      const phrase = seg.slice(1, -1).trim();
      if (phrase) {
        result.quotedPhrases.push(normalizeText(phrase));
        result.hasStructuredSyntax = true;
        addChip(`"${phrase}"`, seg, 'text');
      }
      i++;
      continue;
    }

    // Negation: -VOID or -"cancelled"
    if (seg.startsWith('-') && seg.length > 1) {
      const negVal = seg.slice(1).replace(/^"|"$/g, '').trim();
      if (negVal) {
        result.negatedTokens.push(normalizeText(negVal));
        result.hasStructuredSyntax = true;
        addChip(`Exclude: ${negVal}`, seg, 'negate');
      }
      i++;
      continue;
    }

    // Structured field operator: key:value
    const kvMatch = seg.match(/^([a-z]+):(.+)$/i);
    if (kvMatch) {
      const rawKey = kvMatch[1].toLowerCase();
      const canonical = FIELD_ALIAS_MAP[rawKey];
      const rawVal = kvMatch[2].replace(/^"|"$/g, '').trim();
      if (canonical && rawVal) {
        result.hasStructuredSyntax = true;
        if (canonical === 'vol') {
          const parsedVol = parseVolumeCondition(rawVal);
          if (parsedVol.ok) {
            if (parsedVol.min !== undefined) result.volumeMin = parsedVol.min;
            if (parsedVol.max !== undefined) result.volumeMax = parsedVol.max;
            addChip(`Vol: ${rawVal}`, seg, 'volume');
            i++;
            continue;
          }
        }
        if (canonical === 'date') {
          const dt = parseDateToken(rawVal, referenceDateIso);
          if (dt) {
            result.dateTokens.push(dt);
            if (dt.startDate && dt.endDate) {
              result.extractedStartDate = dt.startDate;
              result.extractedEndDate = dt.endDate;
            }
            addChip(`Date: ${dt.label}`, seg, 'date');
            i++;
            continue;
          }
        }
        if (canonical === 'cat') {
          const up = rawVal.toUpperCase();
          if (up === 'INT' || up === 'INTERNATIONAL') result.extractedCategory = 'INT';
          else if (up === 'DOM' || up === 'DOMESTIC') result.extractedCategory = 'DOM';
          else if (up === 'VOID' || up === 'CANCELLED') result.extractedCategory = 'VOID';
          else if (up === 'SEA' || up === 'SEAPLANE') result.extractedCategory = 'SEA';
        }
        if (canonical === 'eq') {
          result.extractedEquipment = rawVal.toUpperCase();
        }
        if (!result.fieldFilters[canonical]) result.fieldFilters[canonical] = [];
        result.fieldFilters[canonical].push(normalizeText(rawVal));
        addChip(`${canonical}: ${rawVal}`, seg, 'field');
        i++;
        continue;
      }
    }

    // Standalone single-token date (e.g. "13-dec", "13-dec-25", "2025-12-13", "december", "today")
    const dt = parseDateToken(seg, referenceDateIso);
    if (dt) {
      result.dateTokens.push(dt);
      result.hasStructuredSyntax = true;
      addChip(`Date: ${dt.label}`, seg, 'date');
      if (dt.startDate && dt.endDate) {
        result.extractedStartDate = result.extractedStartDate
          ? (dt.startDate < result.extractedStartDate ? dt.startDate : result.extractedStartDate)
          : dt.startDate;
        result.extractedEndDate = result.extractedEndDate
          ? (dt.endDate > result.extractedEndDate ? dt.endDate : result.extractedEndDate)
          : dt.endDate;
      }
      i++;
      continue;
    }

    // Standalone volume comparison shorthand e.g. ">30000" or "<5000"
    if (/^(>=|<=|>|<)\d+/.test(seg)) {
      const parsedVol = parseVolumeCondition(seg);
      if (parsedVol.ok) {
        result.hasStructuredSyntax = true;
        if (parsedVol.min !== undefined) result.volumeMin = parsedVol.min;
        if (parsedVol.max !== undefined) result.volumeMax = parsedVol.max;
        addChip(`Vol: ${seg}`, seg, 'volume');
        i++;
        continue;
      }
    }

    // Plain free-text token
    result.freeTokens.push(normalizeText(seg));
    i++;
  }

  return result;
}

/**
 * Extracts highlightable display tokens from a parsed archive query.
 */
export function extractDisplayTokens(parsed: ParsedArchiveQuery): string[] {
  const tokens: string[] = [...parsed.freeTokens, ...parsed.quotedPhrases];
  Object.values(parsed.fieldFilters).forEach(arr => tokens.push(...arr));
  parsed.dateTokens.forEach(dt => {
    tokens.push(dt.label);
    if (dt.isoDate) tokens.push(dt.isoDate);
    if (dt.month && dt.day) {
      tokens.push(`${pad2(dt.day)}-${MONTH_SHORT[dt.month]}`);
    }
  });
  return Array.from(new Set(tokens.map(t => t.trim()).filter(t => t.length >= 2)));
}

// ── All-Column Archive Record Matcher ───────────────────────────────────────

function getRecordDateIso(record: Record<string, any>): string {
  const raw = record.operationalDate || record.date || record.timestampStart || record.timestampClearance || record.created_at || '';
  if (!raw) return '';
  const m = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return '';
}

function recordMatchesDateToken(record: Record<string, any>, dt: ParsedDateToken): boolean {
  const iso = getRecordDateIso(record);
  if (!iso) return false;
  if (dt.isoDate) return iso === dt.isoDate;
  if (dt.startDate && dt.endDate) return iso >= dt.startDate && iso <= dt.endDate;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3) return false;
  const [y, mo, d] = parts;
  if (dt.year !== undefined && y !== dt.year) return false;
  if (dt.month !== undefined && mo !== dt.month) return false;
  if (dt.day !== undefined && d !== dt.day) return false;
  return true;
}

export interface ArchiveMatchResult {
  matched: boolean;
  score: number;
  matchedColumns: string[];
}

export interface ArchiveMatchOptions {
  staffNameLookup?: (id?: string) => string;
  tab?: string;
}

function buildRecordColumns(record: Record<string, any>, options?: ArchiveMatchOptions): Record<string, string> {
  const staffLookup = options?.staffNameLookup;
  const dateIso = getRecordDateIso(record);
  const dateVariants = [
    ...getDateFormatVariants(dateIso),
    ...getDateFormatVariants(record.operationalDate),
    ...getDateFormatVariants(record.date),
    ...getDateFormatVariants(record.timestampStart),
  ];

  const isCancelled =
    String(record.intDom || '').toUpperCase() === 'VOID' ||
    String(record.airline || record.co || record.remarks || '').toUpperCase().includes('CANCELLED DELIVERY');
  const derivedCat = isCancelled
    ? 'VOID CANCELLED'
    : String(record.intDom || (record.isDomestic ? 'DOM DOMESTIC' : 'INT INTERNATIONAL'));

  const flightNo = String(record.flightNumber || '');
  const stationRaw = String(record.station || '');
  const stationFromFlight = flightNo.startsWith('GROUND-LFS')
    ? 'LFS LANDSIDE'
    : flightNo.startsWith('GROUND-AFS')
    ? 'AFS AIRSIDE'
    : '';
  const stationExpanded = `${stationRaw} ${stationFromFlight} ${stationRaw.toUpperCase() === 'LFS' ? 'LANDSIDE' : stationRaw.toUpperCase() === 'AFS' ? 'AIRSIDE' : ''}`.trim();

  const resolvedOpName = staffLookup ? staffLookup(record.operatorId) : '';
  const resolvedTacName = staffLookup ? staffLookup(record.tacticalOperator) : '';
  const resolvedOffName = staffLookup ? staffLookup(record.officer) : '';

  const volNum = Number(record.volume ?? record.observedLiters ?? record.volume15Liters ?? NaN);
  const volText = Number.isFinite(volNum) ? `${volNum} ${volNum.toLocaleString()}` : '';

  const meterOpen = record.meterOpen != null ? `${record.meterOpen} ${Number(record.meterOpen).toLocaleString()}` : '';
  const meterClose = record.meterClose != null ? `${record.meterClose} ${Number(record.meterClose).toLocaleString()}` : '';

  const cols: Record<string, string> = {
    id: String(record.id || ''),
    date: Array.from(new Set(dateVariants)).join(' '),
    flight: `${flightNo} ${compactCode(flightNo)}`.trim(),
    airline: `${record.airline || ''} ${record.co || ''} ${record.vesselName || ''}`.trim(),
    reg: `${record.aircraftReg || ''} ${compactCode(record.aircraftReg)}`.trim(),
    type: String(record.aircraftType || ''),
    eq: `${record.vehicleId || ''} ${compactCode(record.vehicleId)} ${record.equipmentName || ''}`.trim(),
    stand: String(record.stand || ''),
    pit: String(record.pitNumber || ''),
    ticket: `${record.deliveryNumber || ''} ${compactCode(record.deliveryNumber)} ${record.invoiceNumber || ''} ${record.shipmentNo || ''}`.trim(),
    cat: `${derivedCat} ${record.logType || ''} ${record.isAdhoc ? 'ADHOC' : ''}`.trim(),
    operator: `${record.operatorId || ''} ${record.operatorName || ''} ${record.tacticalOperator || ''} ${resolvedOpName} ${resolvedTacName}`.trim(),
    officer: `${record.officer || ''} ${resolvedOffName} ${record.supervisorName || ''}`.trim(),
    route: `${record.route || ''} ${record.destination || ''}`.trim(),
    payment: `${record.paymentType || ''} ${record.paymentMode || ''}`.trim(),
    status: String(record.status || ''),
    station: stationExpanded,
    fuel: `${record.fuelType || ''} ${record.product || ''}`.trim(),
    tank: `${record.sourceTankId || ''} ${record.tanksLabel || ''} ${record.logType === 'BRIDGING' ? record.aircraftReg || '' : ''}`.trim(),
    vessel: `${record.vesselName || ''} ${record.logType === 'MARINE' ? `${flightNo} ${record.operatorName || ''}` : ''}`.trim(),
    shipment: `${record.shipmentNo || ''} ${record.shipmentNumber || ''}`.trim(),
    vol: volText,
    meter: `${meterOpen} ${meterClose}`.trim(),
    timings: `${record.std || ''} ${record.tobt || ''} ${record.frtAirline || ''} ${record.frtAocc || ''} ${record.frtFor || ''} ${record.timestampStart || ''} ${record.timestampFinalEnd || ''} ${record.startTime || ''} ${record.endTime || ''}`.trim(),
    signer: `${record.signerName || ''} ${record.signerDesignation || ''} ${record.signerEmail || ''}`.trim(),
    metrics: `${record.psi ?? ''} ${record.lpm ?? ''} ${record.density ?? ''} ${record.temperature ?? ''} ${record.quantityMt ?? ''} ${record.blDensity ?? ''} ${record.wcf ?? ''}`.trim(),
    remarks: `${record.remarks || ''} ${record.preparedBy || ''}`.trim(),
  };

  return cols;
}

function fieldValueMatches(expected: string, actualColText: string): boolean {
  const normExpected = normalizeText(expected);
  const normActual = normalizeText(actualColText);
  if (!normExpected || !normActual) return false;
  if (normActual.includes(normExpected)) return true;
  const cExp = compactCode(normExpected);
  const cAct = compactCode(normActual);
  if (cExp.length >= 2 && cAct.includes(cExp)) return true;
  const m = scoreFieldMatch(normExpected, normActual);
  return m.score >= 3.2;
}

/**
 * Matches ANY archive record (FlightLog, BridgingLog, NormalizedMarineDischarge) against ALL columns
 * using structured filters, smart date tokens, volume ranges, negations, quoted phrases, and fuzzy tokens.
 */
export function matchesArchiveRecord(
  record: Record<string, any>,
  parsed: ParsedArchiveQuery,
  options?: ArchiveMatchOptions
): ArchiveMatchResult {
  if (
    parsed.freeTokens.length === 0 &&
    parsed.quotedPhrases.length === 0 &&
    parsed.negatedTokens.length === 0 &&
    Object.keys(parsed.fieldFilters).length === 0 &&
    parsed.dateTokens.length === 0 &&
    parsed.volumeMin === undefined &&
    parsed.volumeMax === undefined
  ) {
    return { matched: true, score: 1, matchedColumns: [] };
  }

  const cols = buildRecordColumns(record, options);
  const allText = Object.values(cols).filter(Boolean).join(' ');
  const allNorm = normalizeText(allText);
  const allCompact = compactCode(allText);
  const matchedColumns = new Set<string>();
  let score = 0;

  // 1. Date tokens (AND)
  for (const dt of parsed.dateTokens) {
    if (!recordMatchesDateToken(record, dt)) {
      return { matched: false, score: 0, matchedColumns: [] };
    }
    matchedColumns.add('date');
    score += 5;
  }

  // 2. Volume range filter
  if (parsed.volumeMin !== undefined || parsed.volumeMax !== undefined) {
    const vol = Number(record.volume ?? record.volume15Liters ?? record.observedLiters ?? NaN);
    if (!Number.isFinite(vol)) return { matched: false, score: 0, matchedColumns: [] };
    if (parsed.volumeMin !== undefined && vol < parsed.volumeMin) return { matched: false, score: 0, matchedColumns: [] };
    if (parsed.volumeMax !== undefined && vol > parsed.volumeMax) return { matched: false, score: 0, matchedColumns: [] };
    matchedColumns.add('vol');
    score += 4;
  }

  // 3. Field-specific filters (AND)
  for (const [key, values] of Object.entries(parsed.fieldFilters)) {
    const colText = cols[key] ?? allText;
    for (const val of values) {
      if (!fieldValueMatches(val, colText)) {
        // Also try synonyms for cat/station/fuel
        const syns = expandSynonyms(val);
        const synHit = syns.some(s => normalizeText(colText).includes(s));
        if (!synHit) {
          return { matched: false, score: 0, matchedColumns: [] };
        }
      }
      matchedColumns.add(key);
      score += 6;
    }
  }

  // 4. Negated tokens (must NOT match any column)
  for (const neg of parsed.negatedTokens) {
    if (allNorm.includes(neg)) {
      return { matched: false, score: 0, matchedColumns: [] };
    }
  }

  // 5. Quoted phrases (must appear verbatim across columns)
  for (const phrase of parsed.quotedPhrases) {
    let found = false;
    for (const [colName, colVal] of Object.entries(cols)) {
      if (normalizeText(colVal).includes(phrase)) {
        found = true;
        matchedColumns.add(colName);
        score += 7;
        break;
      }
    }
    if (!found && !allNorm.includes(phrase)) {
      return { matched: false, score: 0, matchedColumns: [] };
    }
  }

  // 6. Free tokens (AND across all columns with compact + synonym + fuzzy tolerance)
  for (const tok of parsed.freeTokens) {
    const cTok = compactCode(tok);
    let bestColScore = 0;
    let bestCol = '';

    for (const [colName, colVal] of Object.entries(cols)) {
      if (!colVal) continue;
      const m = scoreFieldMatch(tok, colVal);
      if (m.score > bestColScore) {
        bestColScore = m.score;
        bestCol = colName;
      }
    }

    // Fallback: compact code check across whole row (e.g. "ek652" vs "EK 652" or "mle451200" vs "MLE-451200")
    if (bestColScore === 0 && cTok.length >= 2 && allCompact.includes(cTok)) {
      bestColScore = 4.5;
      bestCol = 'flight';
    }

    // Fallback: domain synonyms (e.g. "landside" -> "lfs", "emirates" -> "ek")
    if (bestColScore === 0) {
      const syns = expandSynonyms(tok);
      for (const syn of syns) {
        for (const [colName, colVal] of Object.entries(cols)) {
          if (!colVal) continue;
          const m = scoreFieldMatch(syn, colVal);
          if (m.score >= 4.8 && m.matchType !== 'fuzzy') {
            bestColScore = m.score * 0.7;
            bestCol = colName;
            break;
          }
        }
        if (bestColScore > 0) break;
      }
    }

    if (bestColScore === 0) {
      return { matched: false, score: 0, matchedColumns: [] };
    }

    if (bestCol) matchedColumns.add(bestCol);
    score += bestColScore;
  }

  return {
    matched: true,
    score: Math.max(1, score),
    matchedColumns: Array.from(matchedColumns),
  };
}
