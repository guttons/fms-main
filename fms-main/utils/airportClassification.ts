/**
 * Authoritative Destination-Based INT / DOM Flight Classification Utility
 * Velana International Airport (MLE / VRMM) — Maldives Airports Company Ltd (MACL)
 *
 * Aviation Rule:
 *   Always determine INTERNATIONAL vs DOMESTIC from the flight's destination/origin/route
 *   airports first — NEVER assume domestic solely from carrier code (e.g. Maldivian Q2,
 *   Manta Air NR, Flyme VP operate international routes such as TRV, COK, BLR, DAC, TFU,
 *   PEK, MEL, BKK, JED alongside domestic Maldives atoll routes).
 */

export type FlightScope = 'INT' | 'DOM';

export type RouteHaulBand =
  | 'DOMESTIC'
  | 'REGIONAL'
  | 'MEDIUM_HAUL'
  | 'LONG_HAUL'
  | 'ULTRA_LONG_HAUL';

/** Velana International Airport (Home Hub) identifiers */
export const HOME_HUB_CODES = new Set<string>([
  'MLE',
  'VRMM',
  'MALE',
  'VELANA',
]);

/**
 * Complete Registry of Maldives Domestic Airports (IATA + MACL Slot Sheet Variants).
 * Verified against MACL Summer 2026 & Winter 2026-27 Slot Coordination workbooks
 * and Maldives Civil Aviation Authority (MCAA) aerodrome registry.
 */
export const MALDIVES_DOMESTIC_AIRPORTS: Record<string, string> = {
  MLE: 'Velana International Airport (Malé)',
  GAN: 'Gan International Airport (Addu)',
  HAQ: 'Hanimaadhoo International Airport (Haa Dhaalu)',
  NMF: 'Maafaru International Airport (Noonu)',
  VAM: 'Villa International Airport Maamigili (Alif Dhaal)',
  KDM: 'Kaadedhdhoo Airport (Gaafu Dhaalu)',
  KDO: 'Kadhdhoo Airport (Laamu)',
  FVM: 'Fuvahmulah Airport (Gnaviyani)',
  DRV: 'Dharavandhoo Airport (Baa)',
  TMF: 'Thimarafushi Airport (Thaa)',
  IFU: 'Ifuru Airport (Raa)',
  IFR: 'Ifuru Airport (MACL Code Variant)',
  GKK: 'Kooddoo Airport (Gaafu Alifu)',
  DDD: 'Dhaalu Airport / Kudahuvadhoo (Dhaalu)',
  HDK: 'Kulhudhuffushi Airport (Haa Dhaalu)',
  FND: 'Funadhoo Airport (Shaviyani)',
  FDN: 'Funadhoo Airport (MACL Code Variant)',
  RUL: 'Maavarulu Airport (Gaafu Dhaalu)',
  HRF: 'Hoarafushi Airport (Haa Alifu)',
  FMT: 'Faresmaathodaa Airport (Gaafu Dhaalu)',
  LMV: 'Madivaru Airport (Lhaviyani)',
  MUM: 'Madivaru Airport (MACL Code Variant)',
  // Reserve / alias domestic codes used in FIDS/manual entries
  DQA: 'Maldives Domestic Aerodrome',
  KDH: 'Kadhdhoo Airport (Alias)',
  MDV: 'Madivaru Airport (Alias)',
  DOM: 'Maldives Domestic Sector',
};

export const MALDIVES_DOMESTIC_IATA_SET = new Set<string>(
  Object.keys(MALDIVES_DOMESTIC_AIRPORTS)
);

/** Maldives ICAO prefixes (VR**) & known aerodrome ICAO codes */
export const MALDIVES_DOMESTIC_ICAO_SET = new Set<string>([
  'VRMM', 'VRMG', 'VRMH', 'VRDA', 'VRMV', 'VRMT', 'VRMO', 'VRMR',
  'VRMD', 'VRNT', 'VREI', 'VRUK', 'VRMK', 'VRBK', 'VRFN', 'VRMU',
  'VRHF', 'VRFM', 'VRML',
]);

/** Full Maldives island / airport names that may appear in FIDS or flight logs */
export const MALDIVES_DOMESTIC_NAMES_SET = new Set<string>([
  'MALE', 'VELANA', 'GAN', 'ADDU', 'HANIMAADHOO', 'MAAFARU',
  'MAAMIGILI', 'KAADEDHDHOO', 'KADHDHOO', 'FUVAHMULAH', 'DHARAVANDHOO',
  'THIMARAFUSHI', 'IFURU', 'KOODDOO', 'DHAALU', 'KUDAHUVADHOO',
  'KULHUDHUFFUSHI', 'FUNADHOO', 'MAAVARULU', 'HOARAFUSHI',
  'FARESMAATHODAA', 'MADIVARU', 'DOMESTIC',
]);

const IGNORED_ROUTE_TOKENS = new Set<string>([
  '', '-', '--', '---', 'N/A', 'NA', 'TBA', 'TBD', 'NONE', 'NULL', 'UNKNOWN', 'VIA', 'TO', 'FROM',
]);

const EXPLICIT_INT_TOKENS = new Set<string>(['INT', 'INTL', 'INTERNATIONAL']);

/** Route haul bands from MLE (Great-Circle flight time bands for aviation uplift modeling) */
const ULTRA_LONG_HAUL_CODES = new Set<string>(['MEL', 'SYD', 'PER', 'BNE', 'JFK', 'EWR', 'LAX']);
const LONG_HAUL_CODES = new Set<string>([
  'LHR', 'LGW', 'MAN', 'CDG', 'ORY', 'FRA', 'MUC', 'BER', 'ZRH', 'VIE',
  'MXP', 'FCO', 'VRN', 'MAD', 'BRU', 'WAW', 'PRG', 'OTP', 'SOF', 'MSQ',
  'IST', 'SVO', 'VKO', 'OVB', 'PEK', 'PKX', 'PVG', 'ICN', 'NRT', 'HND', 'UKB',
]);
const MEDIUM_HAUL_CODES = new Set<string>([
  'DXB', 'DWC', 'AUH', 'SHJ', 'AAN', 'DOH', 'BAH', 'RUH', 'JED', 'RSI', 'MCT', 'KWI',
  'KUL', 'PEN', 'JHB', 'SIN', 'BKK', 'DMK', 'SGN', 'CGK', 'KMG', 'CKG', 'TFU', 'CAN',
  'HKG', 'XMN', 'TAS', 'ALA', 'NQZ', 'NZQ', 'GYD', 'EVN', 'DAR', 'NBO', 'ADD',
]);
const REGIONAL_CODES = new Set<string>([
  'CMB', 'HRI', 'TRV', 'COK', 'MAA', 'BLR', 'HYD', 'BOM', 'DEL', 'CCU', 'JAI', 'DAC', 'CGP', 'KTM',
]);

/** Check if a single normalized token represents a Maldivian domestic airport */
export function isMaldivesAirportCode(rawCode?: string | null): boolean {
  if (!rawCode) return false;
  const token = String(rawCode).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!token) return false;
  if (MALDIVES_DOMESTIC_IATA_SET.has(token)) return true;
  if (MALDIVES_DOMESTIC_ICAO_SET.has(token)) return true;
  if (/^VR[A-Z]{2}$/.test(token)) return true; // All Maldives ICAO aerodromes start with VR
  if (MALDIVES_DOMESTIC_NAMES_SET.has(token)) return true;
  return false;
}

/** Extract clean airport codes/names from origin, destination, and route strings */
export function extractAirportTokens(input?: {
  destination?: string | null;
  origin?: string | null;
  route?: string | null;
} | string | null): string[] {
  if (!input) return [];
  const rawParts: string[] = [];

  if (typeof input === 'string') {
    rawParts.push(input);
  } else {
    // Destination prioritized first, then route, then origin
    if (input.destination) rawParts.push(String(input.destination));
    if (input.route) rawParts.push(String(input.route));
    if (input.origin) rawParts.push(String(input.origin));
  }

  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const part of rawParts) {
    const splits = part
      .toUpperCase()
      .replace(/[➔→➜➝➡⟶↔]/g, '-')
      .replace(/->|<-/g, '-')
      .split(/[\-\/,\|\s\(\)]+/);

    for (const raw of splits) {
      const clean = raw.trim().replace(/[^A-Z0-9]/g, '');
      if (!clean || IGNORED_ROUTE_TOKENS.has(clean)) continue;
      // Ignore pure numbers (e.g. flight numbers accidentally mixed in)
      if (/^\d+$/.test(clean)) continue;
      if (!seen.has(clean)) {
        seen.add(clean);
        tokens.push(clean);
      }
    }
  }

  return tokens;
}

/** Return all non-hub (non-MLE) endpoint airport codes in priority order (destination first) */
export function getNonHubAirports(input?: {
  destination?: string | null;
  origin?: string | null;
  route?: string | null;
} | string | null): string[] {
  return extractAirportTokens(input).filter(t => !HOME_HUB_CODES.has(t));
}

/** Return the primary non-MLE destination/endpoint airport code for a flight or schedule */
export function getPrimaryEndpointAirport(input?: {
  destination?: string | null;
  origin?: string | null;
  route?: string | null;
} | string | null): string {
  const nonHub = getNonHubAirports(input);
  if (nonHub.length > 0) return nonHub[0];
  return '';
}

export interface FlightScopeInput {
  destination?: string | null;
  origin?: string | null;
  route?: string | null;
  flightNumber?: string | null;
  airlineName?: string | null;
  airline?: string | null;
  isDomestic?: boolean | null;
  intDom?: string | null;
  flightCategory?: string | null;
  category?: string | null;
  id?: string | null;
}

/**
 * Authoritative INT vs DOM classifier.
 *
 * Priority Order:
 *   1. Destination / Route / Origin airport inspection (SOURCE OF TRUTH):
 *      - If ANY non-MLE airport on the route is outside Maldives (e.g., TRV, COK, DAC,
 *        TFU, PEK, MEL, BKK, JED, BLR, DXB, LHR) → ALWAYS 'INT' (overrides Q2/NR/VP & DB flags!)
 *      - If non-MLE airports are present and ALL belong to Maldives → ALWAYS 'DOM'
 *   2. Explicit metadata fallback (ONLY when no destination/origin/route exists):
 *      - intDom === 'DOM' | 'INT', isDomestic boolean, category, or carrier fallback
 */
export function classifyFlightScope(input?: FlightScopeInput | null): FlightScope {
  if (!input) return 'INT';

  const nonHubAirports = getNonHubAirports(input);

  if (nonHubAirports.length > 0) {
    // Explicit INT marker token (e.g., fallback 'INT-MLE')
    if (nonHubAirports.some(tok => EXPLICIT_INT_TOKENS.has(tok))) {
      return 'INT';
    }
    // Aviation rule: if ANY stop/destination/origin outside MLE is foreign → INTERNATIONAL
    const hasForeignAirport = nonHubAirports.some(tok => !isMaldivesAirportCode(tok));
    return hasForeignAirport ? 'INT' : 'DOM';
  }

  // Fallback ONLY when no route/origin/destination information is present
  const intDomUpper = String(input.intDom || '').trim().toUpperCase();
  if (intDomUpper === 'INT' || intDomUpper === 'INTERNATIONAL') return 'INT';
  if (intDomUpper === 'DOM' || intDomUpper === 'DOMESTIC') return 'DOM';

  if (input.isDomestic === true) return 'DOM';
  if (input.isDomestic === false) return 'INT';

  const cat = String(input.flightCategory || input.category || '').trim().toLowerCase();
  if (cat === 'domestic' || cat === 'dom') return 'DOM';
  if (cat === 'international' || cat === 'int' || cat === 'intl') return 'INT';

  if (typeof input.id === 'string' && (input.id.startsWith('dom-') || input.id.startsWith('d-'))) {
    return 'DOM';
  }

  const flt = String(input.flightNumber || '').replace(/\s+/g, '').toUpperCase();
  if (flt.startsWith('VP') || flt.startsWith('NR') || flt.startsWith('Q2')) {
    return 'DOM';
  }

  const air = String(input.airlineName || input.airline || '').toUpperCase();
  if (['MANTA', 'FLYME', 'VILLA', 'MALDIVIAN'].some(n => air.includes(n))) {
    return 'DOM';
  }

  return 'INT';
}

/** Boolean convenience wrapper around classifyFlightScope */
export function isRouteDomestic(input?: FlightScopeInput | null): boolean {
  return classifyFlightScope(input) === 'DOM';
}

/**
 * Determine Great-Circle Haul Band from destination/route for aviation uplift modeling.
 */
export function getRouteHaulBand(input?: FlightScopeInput | string | null): RouteHaulBand {
  if (!input) return 'MEDIUM_HAUL';
  const obj: FlightScopeInput = typeof input === 'string' ? { route: input } : input;

  if (classifyFlightScope(obj) === 'DOM') return 'DOMESTIC';

  const airports = getNonHubAirports(obj);
  if (airports.some(a => ULTRA_LONG_HAUL_CODES.has(a))) return 'ULTRA_LONG_HAUL';
  if (airports.some(a => LONG_HAUL_CODES.has(a))) return 'LONG_HAUL';
  if (airports.some(a => MEDIUM_HAUL_CODES.has(a))) return 'MEDIUM_HAUL';
  if (airports.some(a => REGIONAL_CODES.has(a))) return 'REGIONAL';

  return 'MEDIUM_HAUL';
}

/**
 * Extract valid 2-character IATA (including alphanumeric codes like Q2, 6E, 3U, 8D, G9, B4, C6)
 * or 3-character ICAO carrier designator from a flight number.
 */
export function extractIataAirlineCode(flightNumber?: string | null): string {
  const clean = String(flightNumber || '').trim().replace(/\s+/g, '').toUpperCase();
  if (!clean) return '';

  // Match 2-char IATA alphanumeric prefix followed by flight digits (e.g., Q2701 -> Q2, 6E1127 -> 6E, EK652 -> EK)
  const iataMatch = clean.match(/^([A-Z]\d|\d[A-Z]|[A-Z]{2})\d+/);
  if (iataMatch) return iataMatch[1];

  // Match 3-letter ICAO prefix followed by flight digits (e.g., UAE652 -> UAE)
  const icaoMatch = clean.match(/^([A-Z]{3})\d+/);
  if (icaoMatch) return icaoMatch[1];

  return clean.slice(0, 2);
}

/**
 * Check if a schedule entry represents a departing/turnaround fueling leg at VIA (MLE).
 * Arrival-only rows (e.g., Q2701 TRV-MLE with STA only & no STD, or NR421 DDD-MLE with STA only)
 * arrive already fueled from origin and MUST NOT be double-counted alongside their paired departure leg.
 */
export function isDepartureFuelingLeg(sch?: {
  sta?: string | null;
  std?: string | null;
  origin?: string | null;
  destination?: string | null;
} | null): boolean {
  if (!sch) return false;
  const cleanTime = (t?: string | null) => {
    const s = String(t || '').trim();
    if (!s || s === '-' || s === '--:--' || s.toUpperCase() === 'N/A') return '';
    return s;
  };

  const std = cleanTime(sch.std);
  const sta = cleanTime(sch.sta);
  const orig = String(sch.origin || '').trim().toUpperCase();
  const dest = String(sch.destination || '').trim().toUpperCase();

  // Has scheduled departure time from MLE → definitely departs & uplifts fuel
  if (std) return true;

  // No STD, has STA, and ends at MLE → arrival-only leg (no fuel uplift at MLE)
  if (sta && !std && dest === 'MLE' && orig !== 'MLE') return false;

  // Explicit outbound leg from MLE even if time is missing
  if (orig === 'MLE' && dest && dest !== 'MLE') return true;

  // Fallback for turnaround rows without explicit times
  return !sta;
}

export type ScheduleValidityStatus = 'ACTIVE' | 'UPCOMING' | 'EXPIRED' | 'INACTIVE';

/**
 * Determine real-time schedule status against today's MVT date.
 * Any schedule whose effectiveTo date has passed is automatically EXPIRED (inactive).
 */
export function getScheduleValidityStatus(
  sch?: { isActive?: boolean; effectiveFrom?: string | null; effectiveTo?: string | null } | null,
  todayStr?: string
): ScheduleValidityStatus {
  if (!sch) return 'INACTIVE';
  const today = (todayStr || '').slice(0, 10);
  const from = (sch.effectiveFrom || '').slice(0, 10);
  const to = (sch.effectiveTo || '').slice(0, 10);

  if (today.length === 10 && to.length === 10 && to < today) {
    return 'EXPIRED';
  }
  if (sch.isActive === false) {
    return 'INACTIVE';
  }
  if (today.length === 10 && from.length === 10 && from > today) {
    return 'UPCOMING';
  }
  return 'ACTIVE';
}

export function isScheduleExpired(
  sch?: { effectiveTo?: string | null } | null,
  todayStr?: string
): boolean {
  if (!sch?.effectiveTo || !todayStr) return false;
  const to = sch.effectiveTo.slice(0, 10);
  const today = todayStr.slice(0, 10);
  return to.length === 10 && today.length === 10 && to < today;
}
