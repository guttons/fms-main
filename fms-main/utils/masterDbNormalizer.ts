export const MASTER_DB_START_DATE = '2025-01-01';

export interface BigQueryMasterRawRow {
  airline_name?: string;
  flight_number?: string;
  aircraft_reg?: string;
  aircraft_type?: string;
  int_dom?: string;
  is_domestic?: boolean;
  record_count?: number;
}

export interface MasterSeedAirline {
  airline_name: string;
  category: 'INT' | 'DOM';
  iata?: string;
  icao?: string;
  flights: string[];
  aircrafts: Array<{ aircraft_reg: string; aircraft_type: string }>;
  recordCount?: number;
}

export interface KnownAirlineInfo {
  iata: string;
  icao?: string;
  defaultCategory?: 'INT' | 'DOM';
}

export const KNOWN_AIRLINE_CODES: Record<string, KnownAirlineInfo> = {
  // Domestic
  'MALDIVIAN': { iata: 'Q2', icao: 'DIV', defaultCategory: 'DOM' },
  'MANTA AIR': { iata: 'NR', icao: 'MNT', defaultCategory: 'DOM' },
  'VILLA AIR': { iata: 'VP', icao: 'VLA', defaultCategory: 'DOM' },
  // International
  'AEROFLOT': { iata: 'SU', icao: 'AFL', defaultCategory: 'INT' },
  'AIR ARABIA': { iata: 'G9', icao: 'ABY', defaultCategory: 'INT' },
  'AIR ASTANA': { iata: 'KC', icao: 'KZR', defaultCategory: 'INT' },
  'AIR FRANCE': { iata: 'AF', icao: 'AFR', defaultCategory: 'INT' },
  'AIR INDIA': { iata: 'AI', icao: 'AIC', defaultCategory: 'INT' },
  'AIR SEYCHELLES': { iata: 'HM', icao: 'SEY', defaultCategory: 'INT' },
  'AIR VISTARA': { iata: 'UK', icao: 'VTI', defaultCategory: 'INT' },
  'AIRASIA': { iata: 'AK', icao: 'AXM', defaultCategory: 'INT' },
  'ALITALIA': { iata: 'AZ', icao: 'AZA', defaultCategory: 'INT' },
  'AUSTRIAN AIRLINES': { iata: 'OS', icao: 'AUA', defaultCategory: 'INT' },
  'AZERBAIJAN AIRLINES': { iata: 'J2', icao: 'AHY', defaultCategory: 'INT' },
  'AZUR AIR': { iata: 'ZF', icao: 'AZV', defaultCategory: 'INT' },
  'BANGKOK AIRWAYS': { iata: 'PG', icao: 'BKP', defaultCategory: 'INT' },
  'BATIK AIR': { iata: 'OD', icao: 'MXD', defaultCategory: 'INT' },
  'BEIJING CAPITAL AIRLINES': { iata: 'JD', icao: 'CBJ', defaultCategory: 'INT' },
  'BEOND': { iata: 'B4', icao: 'BYD', defaultCategory: 'INT' },
  'BRITISH AIRWAYS': { iata: 'BA', icao: 'BAW', defaultCategory: 'INT' },
  'CENTRUM AIR': { iata: 'C6', icao: 'MFX', defaultCategory: 'INT' },
  'CHINA EASTERN AIRLINES': { iata: 'MU', icao: 'CES', defaultCategory: 'INT' },
  'CHONGQING AIRLINES': { iata: 'OQ', icao: 'CQN', defaultCategory: 'INT' },
  'CONDOR': { iata: 'DE', icao: 'CFG', defaultCategory: 'INT' },
  'DISCOVER AIRLINES': { iata: '4Y', icao: 'OCN', defaultCategory: 'INT' },
  'EDELWEISS AIR': { iata: 'WK', icao: 'EDW', defaultCategory: 'INT' },
  'EMIRATES': { iata: 'EK', icao: 'UAE', defaultCategory: 'INT' },
  'ETIHAD AIRWAYS': { iata: 'EY', icao: 'ETD', defaultCategory: 'INT' },
  'ETHIOPIAN AIRLINES': { iata: 'ET', icao: 'ETH', defaultCategory: 'INT' },
  'EUROWINGS': { iata: 'EW', icao: 'EWG', defaultCategory: 'INT' },
  'FITS AIR': { iata: '8D', icao: 'EXV', defaultCategory: 'INT' },
  'FLYDUBAI': { iata: 'FZ', icao: 'FDB', defaultCategory: 'INT' },
  'FLYNAS': { iata: 'XY', icao: 'KNE', defaultCategory: 'INT' },
  'GO AIR': { iata: 'G8', icao: 'GOW', defaultCategory: 'INT' },
  'GREATER BAY AIRLINES': { iata: 'HB', icao: 'HGB', defaultCategory: 'INT' },
  'GULF AIR': { iata: 'GF', icao: 'GFA', defaultCategory: 'INT' },
  'GULLIVAIR': { iata: 'G2', icao: 'GBG', defaultCategory: 'INT' },
  'HISKY': { iata: 'H4', icao: 'HYS', defaultCategory: 'INT' },
  'HONG KONG AIRLINES': { iata: 'HX', icao: 'CRK', defaultCategory: 'INT' },
  'IBERIA': { iata: 'IB', icao: 'IBE', defaultCategory: 'INT' },
  'INDIGO': { iata: '6E', icao: 'IGO', defaultCategory: 'INT' },
  'ITA AIRWAYS': { iata: 'AZ', icao: 'ITY', defaultCategory: 'INT' },
  'KUWAIT AIRWAYS': { iata: 'KU', icao: 'KAC', defaultCategory: 'INT' },
  'LOT POLISH AIRLINES': { iata: 'LO', icao: 'LOT', defaultCategory: 'INT' },
  'LUFTHANSA': { iata: 'LH', icao: 'DLH', defaultCategory: 'INT' },
  'MALAYSIA AIRLINES': { iata: 'MH', icao: 'MAS', defaultCategory: 'INT' },
  'NEOS': { iata: 'NO', icao: 'NOS', defaultCategory: 'INT' },
  'NORSE': { iata: 'N0', icao: 'NBT', defaultCategory: 'INT' },
  'OMAN AIR': { iata: 'WY', icao: 'OMA', defaultCategory: 'INT' },
  'QATAR AIRWAYS': { iata: 'QR', icao: 'QTR', defaultCategory: 'INT' },
  'RAYA AIRWAYS': { iata: 'TH', icao: 'RMY', defaultCategory: 'INT' },
  'SALAM AIR': { iata: 'OV', icao: 'OMS', defaultCategory: 'INT' },
  'SAUDIA': { iata: 'SV', icao: 'SVA', defaultCategory: 'INT' },
  'SCAT AIRLINES': { iata: 'DV', icao: 'VSV', defaultCategory: 'INT' },
  'SIBERIA AIRLINES': { iata: 'S7', icao: 'SBI', defaultCategory: 'INT' },
  'SICHUAN AIRLINES': { iata: '3U', icao: 'CSC', defaultCategory: 'INT' },
  'SINGAPORE AIRLINES': { iata: 'SQ', icao: 'SIA', defaultCategory: 'INT' },
  'SRILANKAN AIRLINES': { iata: 'UL', icao: 'ALK', defaultCategory: 'INT' },
  'THAI AIRASIA': { iata: 'FD', icao: 'AIQ', defaultCategory: 'INT' },
  'TURKISH AIRLINES': { iata: 'TK', icao: 'THY', defaultCategory: 'INT' },
  'US-BANGLA AIRLINES': { iata: 'BS', icao: 'UBG', defaultCategory: 'INT' },
  'UZBEKISTAN AIRWAYS': { iata: 'HY', icao: 'UZB', defaultCategory: 'INT' },
  'VIETJET AIR': { iata: 'VJ', icao: 'VJC', defaultCategory: 'INT' },
  'VIRGIN ATLANTIC': { iata: 'VS', icao: 'VIR', defaultCategory: 'INT' },
  'WIZZ AIR': { iata: 'W6', icao: 'WZZ', defaultCategory: 'INT' },
  'XIAMEN AIR': { iata: 'MF', icao: 'CXA', defaultCategory: 'INT' },
};

const EXCLUDED_KEYWORDS = [
  'EXTRA',
  'ADHOC',
  'AD-HOC',
  'LOCAL SALES',
  'OTHERS',
  'MALDIVES AIRPORTS',
  'MACL',
  'VOID',
  'SEAPLANE',
  'TRANS MALDIVIAN',
  'TMA',
  'MARINE',
  'GROUND',
  'PRIVATE',
  'TEST',
  'AIRLINES AIRLINES',
];

const INVALID_FLIGHT_TOKENS = new Set(['', '-', '--', '---', 'N/A', 'NA', 'NIL', 'NONE', 'NULL', 'VOID', 'TBA', 'TBD']);
const INVALID_REG_TOKENS = new Set(['', '-', '--', '---', 'N/A', 'NA', 'NIL', 'NONE', 'NULL', 'VOID', 'TBA', 'TBD', '8Q-TBA', 'UNKNOWN']);

export function isExcludedAirlineName(rawName: string): boolean {
  const u = (rawName || '').toUpperCase().trim();
  if (!u || u === 'N/A' || u === 'NIL' || u === '---' || u.startsWith('C/O ')) return true;
  if (EXCLUDED_KEYWORDS.some((kw) => u.includes(kw))) return true;
  return false;
}

export function canonicalizeAirline(
  rawName: string,
  rawIntDom?: string,
  isDomestic?: boolean
): { name: string; category: 'INT' | 'DOM'; iata?: string; icao?: string } | null {
  const trimmed = (rawName || '').trim().replace(/\s+/g, ' ');
  if (isExcludedAirlineName(trimmed)) return null;

  const upper = trimmed.toUpperCase();
  const startsWithIntTag = /^\(INT\)\s*/i.test(upper);

  let canonical = upper;
  if (
    upper.includes('ISLAND AVIATION') ||
    upper === 'MALDIVIAN DOMESTIC' ||
    upper === 'MALDIVIAN' ||
    upper === 'IAS'
  ) {
    canonical = 'MALDIVIAN';
  } else if (upper === 'FLY ME (DOM)' || upper === 'FLY ME' || upper === 'FLYME' || upper === 'VILLA AIR' || upper.includes('VILLA AIR')) {
    canonical = 'VILLA AIR';
  } else if (upper === 'FLY DUBAI' || upper === 'FLYDUBAI') {
    canonical = 'FLYDUBAI';
  } else if (upper === 'SRI LANKAN AIRLINES' || upper === 'SRILANKAN AIRLINES') {
    canonical = 'SRILANKAN AIRLINES';
  } else if (upper === 'THAI AIR ASIA' || upper === 'THAI AIRASIA') {
    canonical = 'THAI AIRASIA';
  } else if (upper === 'AIR ASIA' || upper === 'AIRASIA') {
    canonical = 'AIRASIA';
  } else if (upper === 'FLY NAS' || upper === 'FLYNAS') {
    canonical = 'FLYNAS';
  } else if (upper === 'CAPITAL AIRLINES' || upper === 'BEIJING CAPITAL AIRLINES') {
    canonical = 'BEIJING CAPITAL AIRLINES';
  } else if (upper === 'EUROWINGS DISCOVER' || upper === 'DISCOVER AIRLINES') {
    canonical = 'DISCOVER AIRLINES';
  } else if (upper === 'FLY BEOND' || upper === 'BEOND') {
    canonical = 'BEOND';
  } else if (upper === 'AZUR AIR RUSSIA') {
    canonical = 'AZUR AIR';
  } else if (upper === 'VISTA JET' || upper === 'VISTA JET LIMITED' || upper === 'VISTAJET' || upper === 'VISTAJET LIMITED') {
    canonical = 'VISTAJET';
  }

  const intDomUpper = (rawIntDom || '').toUpperCase().trim();
  let category: 'INT' | 'DOM';
  if (intDomUpper === 'DOM' || isDomestic === true) {
    category = 'DOM';
  } else if (intDomUpper === 'INT') {
    category = 'INT';
  } else if (startsWithIntTag) {
    category = 'INT';
  } else if (canonical === 'MALDIVIAN' || canonical === 'MANTA AIR' || canonical === 'VILLA AIR') {
    category = 'DOM';
  } else {
    category = 'INT';
  }

  const known = KNOWN_AIRLINE_CODES[canonical];
  return {
    name: canonical,
    category,
    iata: known?.iata,
    icao: known?.icao,
  };
}

function cleanFlightNumber(raw?: string): string {
  if (!raw) return '';
  const cleaned = String(raw).replace(/[`'"\s]+/g, '').toUpperCase();
  if (INVALID_FLIGHT_TOKENS.has(cleaned)) return '';
  if (
    cleaned.startsWith('SEAPLANE') ||
    cleaned.startsWith('VESSEL') ||
    cleaned.startsWith('GROUND') ||
    cleaned.startsWith('LOAD-') ||
    cleaned.startsWith('LOAD')
  ) {
    if (cleaned.startsWith('LOAD-')) return '';
    if (cleaned.startsWith('SEAPLANE') || cleaned.startsWith('VESSEL') || cleaned.startsWith('GROUND')) return '';
  }
  return cleaned;
}

function cleanAircraftReg(raw?: string): string {
  if (!raw) return '';
  const cleaned = String(raw).replace(/[`'"]/g, '').trim().toUpperCase().replace(/\s+/g, '');
  if (INVALID_REG_TOKENS.has(cleaned)) return '';
  if (cleaned.length < 3) return '';
  return cleaned;
}

function isBetterAircraftType(candidate: string, existing?: string): boolean {
  const c = (candidate || '').trim().toUpperCase();
  const e = (existing || '').trim().toUpperCase();
  const cInvalid = !c || c === 'UNKNOWN' || c === 'N/A' || c === 'NA' || c === 'NIL' || c === '---';
  const eInvalid = !e || e === 'UNKNOWN' || e === 'N/A' || e === 'NA' || e === 'NIL' || e === '---';
  if (cInvalid) return false;
  if (eInvalid) return true;
  return false;
}

function inferIataFromFlights(flights: Iterable<string>): string | undefined {
  const counts = new Map<string, number>();
  for (const flt of flights) {
    const m = flt.match(/^([A-Z0-9]{2})\d/);
    if (m) {
      const code = m[1];
      counts.set(code, (counts.get(code) || 0) + 1);
    }
  }
  let bestCode: string | undefined;
  let bestCount = 0;
  for (const [code, count] of counts.entries()) {
    if (count > bestCount) {
      bestCode = code;
      bestCount = count;
    }
  }
  return bestCode;
}

export function buildMasterAirlinesFromBigQueryRecords(
  records: BigQueryMasterRawRow[],
  options?: { minRecordCount?: number }
): MasterSeedAirline[] {
  const hasRecordCounts = records.some((r) => typeof r.record_count === 'number' && r.record_count > 0);
  const minRecordCount = options?.minRecordCount ?? 0;

  const grouped = new Map<
    string,
    {
      airline_name: string;
      category: 'INT' | 'DOM';
      iata?: string;
      icao?: string;
      flights: Set<string>;
      aircrafts: Map<string, string>;
      recordCount: number;
    }
  >();

  for (const row of records) {
    const canon = canonicalizeAirline(row.airline_name || '', row.int_dom, row.is_domestic);
    if (!canon) continue;

    const reg = cleanAircraftReg(row.aircraft_reg);
    const flt = cleanFlightNumber(row.flight_number);
    const type = String(row.aircraft_type || '').trim();
    const rowCount = Number(row.record_count || 0) || 0;

    const key = `${canon.category}::${canon.name}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        airline_name: canon.name,
        category: canon.category,
        iata: canon.iata,
        icao: canon.icao,
        flights: new Set<string>(),
        aircrafts: new Map<string, string>(),
        recordCount: 0,
      };
      grouped.set(key, entry);
    }

    entry.recordCount += rowCount;
    if (flt) entry.flights.add(flt);
    if (reg) {
      const existingType = entry.aircrafts.get(reg);
      if (existingType === undefined || isBetterAircraftType(type, existingType)) {
        const normalizedType = type && !['UNKNOWN', 'N/A', 'NA', 'NIL', '---'].includes(type.toUpperCase())
          ? type
          : existingType || 'Unknown';
        entry.aircrafts.set(reg, normalizedType);
      }
    }
  }

  const result: MasterSeedAirline[] = [];
  for (const entry of grouped.values()) {
    if (entry.aircrafts.size === 0) continue;

    const isKnown = Boolean(KNOWN_AIRLINE_CODES[entry.airline_name]);
    if (hasRecordCounts && minRecordCount > 0 && !isKnown && entry.recordCount < minRecordCount) {
      continue;
    }

    const flights = Array.from(entry.flights).sort();
    const aircrafts = Array.from(entry.aircrafts.entries())
      .map(([aircraft_reg, aircraft_type]) => ({ aircraft_reg, aircraft_type }))
      .sort((a, b) => a.aircraft_reg.localeCompare(b.aircraft_reg));

    result.push({
      airline_name: entry.airline_name,
      category: entry.category,
      iata: entry.iata || inferIataFromFlights(flights),
      icao: entry.icao,
      flights,
      aircrafts,
      ...(hasRecordCounts ? { recordCount: entry.recordCount } : {}),
    });
  }

  result.sort((a, b) => {
    if (a.category !== b.category) {
      return a.category === 'DOM' ? -1 : 1;
    }
    return a.airline_name.localeCompare(b.airline_name);
  });

  return result;
}
