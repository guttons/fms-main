export interface AirlineCodeInfo {
  iata: string | null;
  icao: string | null;
  airlineName: string | null;
  cacheKey: string;
}

export interface WingsuitIndex {
  byIata: Record<string, string>;
  byIcao: Record<string, string>;
  fetchedAt: number;
}

export interface ExtractAirlineCodeParams {
  flightNumber?: string;
  code?: string;
  icaoCode?: string;
  airlineName?: string;
}

export const WINGSUIT_DATA_BASE = 'https://cdn.jsdelivr.net/npm/flyt-wingsuit@1/data';
export const WINGSUIT_TAIL_BASE = 'https://cdn.jsdelivr.net/npm/flyt-wingsuit-tail@1/logos/tail';
export const WINGSUIT_SYMBOL_BASE = 'https://cdn.jsdelivr.net/npm/flyt-wingsuit-symbol@1/logos/symbol';
export const RADARBOX_LOGO_BASE = 'https://cdn.jsdelivr.net/gh/Jxck-S/airline-logos@main/radarbox_logos';
export const DEFAULT_TAIL_FALLBACK_URL = '/macl-tail-fallback.png';

const STORAGE_KEY = 'fms_wingsuit_index_v1';
const INDEX_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Local overrides where Flyt Wingsuit maps an IATA code to a different carrier
 * than the one operating at MLE (e.g. M8 is Trans Maldivian Airways locally).
 */
export const LOCAL_WINGSUIT_OVERRIDES: Record<string, string> = {
  M8: 'trans-maldivian-airways-tmw',
};

let memoryIndex: WingsuitIndex | null = null;
let inFlightIndexPromise: Promise<WingsuitIndex> | null = null;
let slugListCache: string[] | null = null;
let slugListSourceRef: WingsuitIndex | null = null;

// Memoized winning URL (or null if every source failed) per cacheKey.
const resolvedUrlCache = new Map<string, string | null>();

function normalizeNameForSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function hasLetter(value: string): boolean {
  return /[A-Z]/.test(value);
}

/**
 * Extracts normalized IATA / ICAO codes and airline name metadata from a flight
 * number or explicit code inputs. Builds a deterministic cache key.
 */
export function extractAirlineCodes(params: ExtractAirlineCodeParams): AirlineCodeInfo {
  const cleanFlight = (params.flightNumber || '').replace(/\s+/g, '').toUpperCase();
  const cleanCode = (params.code || '').replace(/\s+/g, '').toUpperCase();
  const cleanIcaoProp = (params.icaoCode || '').replace(/\s+/g, '').toUpperCase();
  const rawName = (params.airlineName || '').trim();
  const airlineName = rawName.length > 0 ? rawName : null;

  let icao: string | null = null;
  let iata: string | null = null;

  // Explicit 3-letter ICAO code
  if (/^[A-Z]{3}$/.test(cleanIcaoProp)) {
    icao = cleanIcaoProp;
  } else if (/^[A-Z]{3}$/.test(cleanCode)) {
    icao = cleanCode;
  } else {
    const icaoFlightMatch = cleanFlight.match(/^([A-Z]{3})\d/);
    if (icaoFlightMatch) {
      icao = icaoFlightMatch[1];
    }
  }

  // Explicit 2-char IATA code (at least one letter to avoid pure numbers)
  if (/^[A-Z0-9]{2}$/.test(cleanCode) && hasLetter(cleanCode)) {
    iata = cleanCode;
  } else {
    const iataFlightMatch = cleanFlight.match(/^([A-Z0-9]{2})\d/);
    if (iataFlightMatch && hasLetter(iataFlightMatch[1])) {
      iata = iataFlightMatch[1];
    } else if (!icao && cleanFlight.length >= 2) {
      const prefix2 = cleanFlight.slice(0, 2);
      if (/^[A-Z0-9]{2}$/.test(prefix2) && hasLetter(prefix2)) {
        iata = prefix2;
      }
    }
  }

  // If cleanFlight matched a 3-letter ICAO callsign (e.g. VJT701), clear any
  // accidental 2-char IATA derived from the flight number itself.
  if (icao && !(/^[A-Z0-9]{2}$/.test(cleanCode) && hasLetter(cleanCode))) {
    const icaoFlightMatch = cleanFlight.match(/^([A-Z]{3})\d/);
    if (icaoFlightMatch && icaoFlightMatch[1] === icao) {
      iata = null;
    }
  }

  const normalizedName = airlineName ? normalizeNameForSlug(airlineName) : '';
  const keyParts = [iata || '', icao || '', normalizedName].filter(Boolean);
  let cacheKey = keyParts.join('|');
  if (!cacheKey && (cleanFlight || cleanCode)) {
    cacheKey = `RAW:${cleanFlight || cleanCode}`;
  }

  return { iata, icao, airlineName, cacheKey };
}

/**
 * Primary tail logo URL from MACL FIS. Skipped when the flight uses a 3-letter
 * ICAO callsign because FIS only indexes 2-char IATA tail PNGs.
 */
export function getPrimaryTailLogoUrl(info: AirlineCodeInfo): string | null {
  if (info.iata && !info.icao) {
    return `https://fis.com.mv/tail/${info.iata}.png`;
  }
  return null;
}

function isFreshIndex(idx: WingsuitIndex | null): idx is WingsuitIndex {
  if (!idx || typeof idx.fetchedAt !== 'number' || idx.fetchedAt <= 0) return false;
  return Date.now() - idx.fetchedAt < INDEX_TTL_MS;
}

/**
 * Returns the Flyt Wingsuit index from memory or synchronously hydrates it from
 * localStorage when present and within the 7-day TTL.
 */
export function getSyncWingsuitIndex(): WingsuitIndex | null {
  if (isFreshIndex(memoryIndex)) return memoryIndex;
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WingsuitIndex;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.byIata &&
      parsed.byIcao &&
      isFreshIndex(parsed)
    ) {
      memoryIndex = parsed;
      return parsed;
    }
  } catch {
    // Ignore storage errors (SSR, Node, quota, private mode).
  }
  return null;
}

/**
 * Lazily fetches Flyt Wingsuit's IATA & ICAO lookup tables once and caches them
 * in memory + localStorage. Concurrent callers share the same in-flight promise.
 */
export async function loadWingsuitIndex(): Promise<WingsuitIndex> {
  const existing = getSyncWingsuitIndex();
  if (existing) return existing;

  if (inFlightIndexPromise) return inFlightIndexPromise;

  inFlightIndexPromise = (async (): Promise<WingsuitIndex> => {
    try {
      const [iataRes, icaoRes] = await Promise.all([
        fetch(`${WINGSUIT_DATA_BASE}/by-iata.json`),
        fetch(`${WINGSUIT_DATA_BASE}/by-icao.json`),
      ]);
      if (!iataRes.ok || !icaoRes.ok) {
        throw new Error(`Wingsuit index HTTP error: iata=${iataRes.status} icao=${icaoRes.status}`);
      }
      const [byIata, byIcao] = (await Promise.all([
        iataRes.json(),
        icaoRes.json(),
      ])) as [Record<string, string>, Record<string, string>];

      const index: WingsuitIndex = {
        byIata: byIata || {},
        byIcao: byIcao || {},
        fetchedAt: Date.now(),
      };
      memoryIndex = index;
      slugListCache = null;
      slugListSourceRef = null;

      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(index));
        }
      } catch {
        // Storage quota / unavailable — memory cache still works.
      }
      return index;
    } catch {
      inFlightIndexPromise = null;
      return { byIata: {}, byIcao: {}, fetchedAt: 0 };
    }
  })();

  return inFlightIndexPromise;
}

function getAllSlugs(index: WingsuitIndex): string[] {
  if (slugListCache && slugListSourceRef === index) return slugListCache;
  const set = new Set<string>();
  for (const v of Object.values(index.byIcao)) {
    if (v) set.add(v);
  }
  for (const v of Object.values(index.byIata)) {
    if (v) set.add(v);
  }
  slugListCache = Array.from(set);
  slugListSourceRef = index;
  return slugListCache;
}

/**
 * Resolves the Flyt Wingsuit logo slug using local overrides, ICAO code,
 * IATA code, and finally normalized airline name prefix matching.
 */
export function resolveWingsuitSlug(info: AirlineCodeInfo, index: WingsuitIndex): string | null {
  if (info.iata && LOCAL_WINGSUIT_OVERRIDES[info.iata]) {
    return LOCAL_WINGSUIT_OVERRIDES[info.iata];
  }
  if (info.icao && index.byIcao[info.icao]) {
    return index.byIcao[info.icao];
  }
  if (info.iata && index.byIata[info.iata]) {
    return index.byIata[info.iata];
  }
  if (info.airlineName) {
    const norm = normalizeNameForSlug(info.airlineName);
    if (norm.length >= 4) {
      const slugs = getAllSlugs(index);
      const exact = slugs.find((s) => s === norm);
      if (exact) return exact;
      const prefixed = slugs.find((s) => s.startsWith(`${norm}-`));
      if (prefixed) return prefixed;
    }
  }
  return null;
}

/**
 * Returns ordered, deduplicated fallback tail logo URLs (Flyt Wingsuit tail SVG,
 * Flyt Wingsuit symbol SVG, and RadarBox ICAO tail PNG).
 */
export function getFallbackTailLogoUrls(info: AirlineCodeInfo, index: WingsuitIndex): string[] {
  const slug = resolveWingsuitSlug(info, index);
  const urls: string[] = [];

  if (slug) {
    urls.push(`${WINGSUIT_TAIL_BASE}/${slug}.svg`);
    urls.push(`${WINGSUIT_SYMBOL_BASE}/${slug}.svg`);
  }

  let icaoForRadarbox: string | null = info.icao;
  if (!icaoForRadarbox && slug) {
    const suffixMatch = slug.match(/-([a-z]{3})$/);
    if (suffixMatch) {
      icaoForRadarbox = suffixMatch[1].toUpperCase();
    }
  }

  if (icaoForRadarbox) {
    urls.push(`${RADARBOX_LOGO_BASE}/${icaoForRadarbox}.png`);
  }

  urls.push(DEFAULT_TAIL_FALLBACK_URL);

  return Array.from(new Set(urls));
}

export function getCachedTailLogoUrl(cacheKey: string): string | null | undefined {
  if (!cacheKey || !resolvedUrlCache.has(cacheKey)) return undefined;
  return resolvedUrlCache.get(cacheKey);
}

export function cacheTailLogoUrl(cacheKey: string, url: string | null): void {
  if (!cacheKey) return;
  resolvedUrlCache.set(cacheKey, url);
}
