import { useState, useEffect, useCallback } from 'react';

export interface ViaWeatherSnapshot {
  station: string;
  tempC: number;
  dewPointC?: number;
  humidity: number;
  windKnots: number;
  windGustKnots?: number;
  windDirDeg?: number;
  windDirCompass: string;
  windDisplay: string;
  qnhHpa?: number;
  visibilityMeters: number;
  visibilityLabel: string;
  visibilityStatus: 'good' | 'moderate' | 'low';
  conditionLabel: string;
  conditionKind: 'clear' | 'partly_cloudy' | 'cloudy' | 'rain' | 'storm';
  hasThunderstormRisk: boolean;
  trendText?: string;
  rawMetar?: string;
  sigmetText?: string;
  issuedAt?: string;
  source: 'MMS METAR' | 'OPEN-METEO' | 'CACHE';
  updatedAt: string;
  isLive: boolean;
}

const CACHE_KEY = 'fms_via_weather_mms_v3';
const MMS_AVIATION_API = 'https://interlink.meteorology.gov.mv/api/aviation';

// Velana International Airport (VRMM / MLE) coordinates (fallback only)
const VIA_LAT = 4.1918;
const VIA_LON = 73.5291;

const DEFAULT_WEATHER: ViaWeatherSnapshot = {
  station: 'VRMM',
  tempC: 29,
  dewPointC: 24,
  humidity: 74,
  windKnots: 8,
  windDirDeg: 270,
  windDirCompass: 'W',
  windDisplay: '8 KTS W',
  qnhHpa: 1011,
  visibilityMeters: 10000,
  visibilityLabel: '10+ KM',
  visibilityStatus: 'good',
  conditionLabel: 'CLEAR',
  conditionKind: 'clear',
  hasThunderstormRisk: false,
  source: 'CACHE',
  updatedAt: '',
  isLive: false,
};

function degToCompass(deg?: number): string {
  if (deg === undefined || deg === null || isNaN(deg)) return 'VRB';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

function calcRelativeHumidity(tempC: number, dewPointC: number): number {
  const es = Math.exp((17.625 * tempC) / (243.04 + tempC));
  const e = Math.exp((17.625 * dewPointC) / (243.04 + dewPointC));
  return Math.max(0, Math.min(100, Math.round((e / es) * 100)));
}

function formatAviationVisibility(meters?: number): {
  meters: number;
  label: string;
  status: ViaWeatherSnapshot['visibilityStatus'];
} {
  if (meters === undefined || meters === null || isNaN(meters) || meters < 0) {
    return { meters: 10000, label: '10+ KM', status: 'good' };
  }
  const m = Math.round(meters);
  if (m >= 9999) {
    return { meters: 10000, label: '10+ KM', status: 'good' };
  }
  if (m >= 5000) {
    const km = (m / 1000).toFixed(1).replace(/\.0$/, '');
    return { meters: m, label: `${km} KM`, status: m >= 8000 ? 'good' : 'moderate' };
  }
  const roundedM = Math.max(100, Math.round(m / 100) * 100);
  return {
    meters: m,
    label: `${roundedM} M`,
    status: m >= 3000 ? 'moderate' : 'low',
  };
}

function parseMetarTempToken(tok: string): number {
  const neg = tok.startsWith('M');
  const val = parseInt(neg ? tok.slice(1) : tok, 10);
  return neg ? -val : val;
}

/**
 * Official ICAO Annex 3 METAR / SPECI parser tailored for Maldives Meteorological Service (VRMM).
 * Example:
 * "METAR VRMM 130600Z 07005KT 040V130 9999 FEW016TCU FEW017CB BKN270 26/26 Q1011 RETS CB W TEMPO 3000 TSRA="
 */
export function parseMmsVrmmMetar(
  rawText: string,
  issuedAt?: string,
  sigmetText?: string
): ViaWeatherSnapshot | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText.replace(/=+$/, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  // Separate main observation from trend/remarks (TEMPO, BECMG, NOSIG, RMK)
  const trendMatch = cleaned.match(/\b(TEMPO|BECMG|NOSIG|RMK)\b(.*)$/i);
  const mainBody = trendMatch ? cleaned.slice(0, trendMatch.index).trim() : cleaned;
  const trendText = trendMatch && !/^NOSIG$/i.test(trendMatch[1])
    ? `${trendMatch[1].toUpperCase()}${trendMatch[2]}`.trim()
    : undefined;

  // 1. Wind: e.g. 07005KT, 26012G22KT, VRB03KT, 00000KT
  let windKnots = 0;
  let windGustKnots: number | undefined;
  let windDirDeg: number | undefined;
  let windDirCompass = 'VRB';
  let windDisplay = 'CALM';

  const windMatch = mainBody.match(/\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)\b/i);
  if (windMatch) {
    const dirRaw = windMatch[1].toUpperCase();
    const spdRaw = parseInt(windMatch[2], 10);
    const gustRaw = windMatch[3] ? parseInt(windMatch[3], 10) : undefined;
    const isMps = windMatch[4].toUpperCase() === 'MPS';

    windKnots = isMps ? Math.round(spdRaw * 1.94384) : spdRaw;
    windGustKnots = gustRaw !== undefined ? (isMps ? Math.round(gustRaw * 1.94384) : gustRaw) : undefined;

    if (dirRaw === '000' && windKnots === 0) {
      windDirDeg = 0;
      windDirCompass = 'CALM';
      windDisplay = 'CALM';
    } else if (dirRaw === 'VRB') {
      windDirCompass = 'VRB';
      windDisplay = windGustKnots ? `${windKnots}G${windGustKnots} KTS VRB` : `${windKnots} KTS VRB`;
    } else {
      windDirDeg = parseInt(dirRaw, 10);
      windDirCompass = degToCompass(windDirDeg);
      windDisplay = windGustKnots
        ? `${windKnots}G${windGustKnots} KTS ${windDirCompass}`
        : `${windKnots} KTS ${windDirCompass}`;
    }
  }

  // 2. Prevailing Visibility: CAVOK or 4-digit meters after wind group
  let visMeters = 10000;
  const isCavok = /\bCAVOK\b/i.test(mainBody);
  if (isCavok) {
    visMeters = 10000;
  } else {
    // Strip timestamp (130600Z), wind, wind-variation (040V130), QNH (Q1011), and cloud layers before locating 4-digit vis
    const afterWind = windMatch && windMatch.index !== undefined
      ? mainBody.slice(windMatch.index + windMatch[0].length)
      : mainBody;
    const withoutVar = afterWind.replace(/\b\d{3}V\d{3}\b/g, ' ').replace(/\bQ\d{4}\b/g, ' ');
    const visMatch = withoutVar.match(/\b(\d{4})(?:[NSEW]{1,2})?\b/);
    if (visMatch) {
      visMeters = parseInt(visMatch[1], 10);
    }
  }
  const vis = formatAviationVisibility(visMeters);

  // 3. Temperature / Dewpoint: e.g. 26/26 or 30/25
  let tempC = 29;
  let dewPointC: number | undefined;
  let humidity = 75;
  const tempMatch = mainBody.match(/\b(M?\d{2})\/(M?\d{2})\b/);
  if (tempMatch) {
    tempC = parseMetarTempToken(tempMatch[1]);
    dewPointC = parseMetarTempToken(tempMatch[2]);
    humidity = calcRelativeHumidity(tempC, dewPointC);
  }

  // 4. QNH Altimeter Pressure: e.g. Q1011
  let qnhHpa: number | undefined;
  const qnhMatch = cleaned.match(/\bQ(\d{4})\b/i);
  if (qnhMatch) {
    qnhHpa = parseInt(qnhMatch[1], 10);
  }

  // 5. Present Weather & Cloud Condition decoding (main body + thunderstorm awareness)
  const mainUpper = mainBody.toUpperCase();
  const fullUpper = cleaned.toUpperCase();

  let conditionKind: ViaWeatherSnapshot['conditionKind'] = 'clear';
  let conditionLabel = 'CLEAR';

  if (/\b(?:[-+]?TSRA|[-+]?TSGR|[-+]?TS|VCTS|SQ)\b/.test(mainUpper)) {
    conditionKind = 'storm';
    conditionLabel = /\b[-+]?TSRA\b/.test(mainUpper) ? 'THUNDERSTORM / RAIN' : 'THUNDERSTORM';
  } else if (/\bRETS\b/.test(mainUpper)) {
    conditionKind = 'storm';
    conditionLabel = 'RECENT TS / CB';
  } else if (/\b(?:\+RA|\+SHRA|SHRA|RA)\b/.test(mainUpper)) {
    conditionKind = 'rain';
    conditionLabel = /\+/.test(mainUpper) ? 'HEAVY RAIN' : 'RAIN / SHOWER';
  } else if (/\b(?:-RA|-SHRA|-DZ|DZ|VCSH)\b/.test(mainUpper)) {
    conditionKind = 'rain';
    conditionLabel = 'LIGHT SHOWER';
  } else if (/\b(?:FG|BR|HZ)\b/.test(mainUpper)) {
    conditionKind = 'cloudy';
    conditionLabel = /\bFG\b/.test(mainUpper) ? 'FOG' : /\bHZ\b/.test(mainUpper) ? 'HAZE' : 'MIST';
  } else if (/\bOVC\d{3}/.test(mainUpper)) {
    conditionKind = 'cloudy';
    conditionLabel = 'OVERCAST';
  } else if (/\bBKN\d{3}/.test(mainUpper)) {
    conditionKind = 'cloudy';
    conditionLabel = 'BROKEN CLOUDS';
  } else if (/\b(?:SCT|FEW)\d{3}/.test(mainUpper)) {
    conditionKind = 'partly_cloudy';
    conditionLabel = 'PARTLY CLOUDY';
  } else if (isCavok) {
    conditionKind = 'clear';
    conditionLabel = 'CAVOK';
  }

  const hasThunderstormRisk =
    /\b(?:[-+]?TSRA|[-+]?TS|VCTS|RETS)\b/.test(fullUpper) ||
    /\d{3}CB\b/.test(fullUpper) ||
    Boolean(sigmetText && /\bTS\b/i.test(sigmetText));

  return {
    station: 'VRMM',
    tempC,
    dewPointC,
    humidity,
    windKnots,
    windGustKnots,
    windDirDeg,
    windDirCompass,
    windDisplay,
    qnhHpa,
    visibilityMeters: vis.meters,
    visibilityLabel: vis.label,
    visibilityStatus: vis.status,
    conditionLabel,
    conditionKind,
    hasThunderstormRisk,
    trendText,
    rawMetar: cleaned,
    sigmetText: sigmetText?.replace(/=+$/, '').trim() || undefined,
    issuedAt,
    source: 'MMS METAR',
    updatedAt: new Date().toISOString(),
    isLive: true,
  };
}

function decodeWmoCode(code?: number): {
  label: string;
  kind: ViaWeatherSnapshot['conditionKind'];
} {
  if (code === undefined || code === null || isNaN(code)) return { label: 'CLEAR', kind: 'clear' };
  if (code <= 1) return { label: 'CLEAR', kind: 'clear' };
  if (code === 2) return { label: 'PARTLY CLOUDY', kind: 'partly_cloudy' };
  if (code === 3 || code === 45 || code === 48) return { label: 'CLOUDY', kind: 'cloudy' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { label: 'RAIN', kind: 'rain' };
  if (code >= 95) return { label: 'TS / SQUALL', kind: 'storm' };
  return { label: 'FAIR', kind: 'partly_cloudy' };
}

/**
 * Official Velana International Airport (VIA [MLE] / ICAO: VRMM) live aviation METAR & visibility hook.
 * Primary source: Maldives Meteorological Service (https://v2.meteorology.gov.mv/aviation -> interlink.meteorology.gov.mv/api/aviation)
 * Refreshes every 3 minutes so new hourly METARs and SPECI updates appear promptly.
 */
export function useViaWeather(
  refreshIntervalMs: number = 3 * 60 * 1000
): ViaWeatherSnapshot & { refreshWeather: () => Promise<void> } {
  const [weather, setWeather] = useState<ViaWeatherSnapshot>(() => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.tempC === 'number' && typeof parsed.visibilityLabel === 'string') {
          return parsed;
        }
      }
    } catch {}
    return DEFAULT_WEATHER;
  });

  const fetchWeather = useCallback(async () => {
    // 1. Primary: Official Maldives Meteorological Service (MMS) Aviation METAR/SIGMET API
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(MMS_AVIATION_API, {
        signal: controller.signal,
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);

      if (res.ok) {
        const json = await res.json();
        const metars: any[] = Array.isArray(json?.metar) ? json.metar : [];
        const sigmets: any[] = Array.isArray(json?.sigmet) ? json.sigmet : [];

        // Select the newest VRMM (Velana International Airport) METAR / SPECI
        const vrmmMetars = metars
          .filter(
            m =>
              String(m?.station || '').toUpperCase() === 'VRMM' ||
              String(m?.text || '').toUpperCase().includes('VRMM')
          )
          .sort(
            (a, b) =>
              new Date(b?.issued_at || 0).getTime() - new Date(a?.issued_at || 0).getTime()
          );

        const latestVrmm = vrmmMetars[0];
        const latestSigmet = sigmets
          .filter(
            s =>
              String(s?.station || '').toUpperCase() === 'VRMM' ||
              String(s?.text || '').toUpperCase().includes('VRMF')
          )
          .sort(
            (a, b) =>
              new Date(b?.issued_at || 0).getTime() - new Date(a?.issued_at || 0).getTime()
          )[0];

        if (latestVrmm?.text) {
          const parsed = parseMmsVrmmMetar(
            latestVrmm.text,
            latestVrmm.issued_at,
            latestSigmet?.text
          );
          if (parsed) {
            setWeather(parsed);
            try {
              localStorage.setItem(CACHE_KEY, JSON.stringify(parsed));
            } catch {}
            return;
          }
        }
      }
    } catch {
      // Fall through to secondary source only if MMS API is unreachable
    }

    // 2. Fallback: Open-Meteo surface observation (if MMS network call fails)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${VIA_LAT}&longitude=${VIA_LON}` +
        `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m` +
        `&hourly=visibility&wind_speed_unit=kn&timezone=Indian%2FMaldives&forecast_days=1`;

      const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) return;
      const json = await res.json();
      const cur = json?.current;
      if (!cur) return;

      let rawVisMeters: number | undefined;
      if (Array.isArray(json?.hourly?.time) && Array.isArray(json?.hourly?.visibility)) {
        const curHourPrefix = String(cur.time || '').slice(0, 13);
        const idx = json.hourly.time.findIndex((t: string) => t.startsWith(curHourPrefix));
        if (idx >= 0 && typeof json.hourly.visibility[idx] === 'number') {
          rawVisMeters = json.hourly.visibility[idx];
        }
      }

      const decoded = decodeWmoCode(cur.weather_code);
      const vis = formatAviationVisibility(rawVisMeters);
      const windDeg = typeof cur.wind_direction_10m === 'number' ? Math.round(cur.wind_direction_10m) : 270;
      const windKnots = typeof cur.wind_speed_10m === 'number' ? Math.round(cur.wind_speed_10m) : 8;
      const compass = degToCompass(windDeg);

      const fallback: ViaWeatherSnapshot = {
        station: 'VRMM',
        tempC: typeof cur.temperature_2m === 'number' ? Number(cur.temperature_2m.toFixed(1)) : 29,
        humidity: typeof cur.relative_humidity_2m === 'number' ? Math.round(cur.relative_humidity_2m) : 74,
        windKnots,
        windDirDeg: windDeg,
        windDirCompass: compass,
        windDisplay: `${windKnots} KTS ${compass}`,
        visibilityMeters: vis.meters,
        visibilityLabel: vis.label,
        visibilityStatus: vis.status,
        conditionLabel: decoded.label,
        conditionKind: decoded.kind,
        hasThunderstormRisk: decoded.kind === 'storm',
        source: 'OPEN-METEO',
        updatedAt: new Date().toISOString(),
        isLive: true,
      };

      setWeather(fallback);
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(fallback));
      } catch {}
    } catch {
      // Retain cached weather
    }
  }, []);

  useEffect(() => {
    fetchWeather();
    const interval = setInterval(fetchWeather, refreshIntervalMs);
    return () => clearInterval(interval);
  }, [fetchWeather, refreshIntervalMs]);

  return { ...weather, refreshWeather: fetchWeather };
}
