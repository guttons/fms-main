import { useState, useEffect } from 'react';

export interface ViaWeatherSnapshot {
  tempC: number;
  windKnots: number;
  windDirDeg: number;
  windDirCompass: string;
  precipProb: number;
  humidity: number;
  conditionLabel: string;
  conditionKind: 'clear' | 'partly_cloudy' | 'cloudy' | 'rain' | 'storm';
  updatedAt: string;
  isLive: boolean;
}

const CACHE_KEY = 'fms_via_weather_v1';

// Velana International Airport (VRMM / MLE) coordinates
const VIA_LAT = 4.1918;
const VIA_LON = 73.5291;

const DEFAULT_WEATHER: ViaWeatherSnapshot = {
  tempC: 29.0,
  windKnots: 8,
  windDirDeg: 270,
  windDirCompass: 'W',
  precipProb: 0,
  humidity: 74,
  conditionLabel: 'CLEAR',
  conditionKind: 'clear',
  updatedAt: '',
  isLive: false,
};

function degToCompass(deg?: number): string {
  if (deg === undefined || deg === null || isNaN(deg)) return 'VRB';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

function decodeWmoCode(code?: number): {
  label: string;
  kind: ViaWeatherSnapshot['conditionKind'];
} {
  if (code === undefined || code === null || isNaN(code)) {
    return { label: 'CLEAR', kind: 'clear' };
  }
  if (code === 0) return { label: 'CLEAR', kind: 'clear' };
  if (code === 1) return { label: 'MOSTLY CLEAR', kind: 'clear' };
  if (code === 2) return { label: 'PARTLY CLOUDY', kind: 'partly_cloudy' };
  if (code === 3) return { label: 'OVERCAST', kind: 'cloudy' };
  if (code === 45 || code === 48) return { label: 'MIST / HAZE', kind: 'cloudy' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: code >= 63 || code >= 81 ? 'HEAVY RAIN' : 'LIGHT RAIN', kind: 'rain' };
  }
  if (code >= 95) return { label: 'TS / SQUALL', kind: 'storm' };
  return { label: 'FAIR', kind: 'partly_cloudy' };
}

/**
 * Live airfield weather telemetry for Velana International Airport (VIA [MLE] / ICAO: VRMM).
 * Fetches Open-Meteo surface METAR-equivalent readings every 10 minutes with localStorage cache.
 */
export function useViaWeather(refreshIntervalMs: number = 10 * 60 * 1000): ViaWeatherSnapshot {
  const [weather, setWeather] = useState<ViaWeatherSnapshot>(() => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.tempC === 'number') {
          return parsed;
        }
      }
    } catch {}
    return DEFAULT_WEATHER;
  });

  useEffect(() => {
    let cancelled = false;

    const fetchWeather = async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${VIA_LAT}&longitude=${VIA_LON}` +
          `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m` +
          `&hourly=precipitation_probability&wind_speed_unit=kn&timezone=Indian%2FMaldives&forecast_days=1`;

        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        clearTimeout(timer);
        if (!res.ok) return;
        const json = await res.json();
        const cur = json?.current;
        if (!cur || cancelled) return;

        // Match current hour precipitation probability if provided
        let precipProb = 0;
        if (Array.isArray(json?.hourly?.time) && Array.isArray(json?.hourly?.precipitation_probability)) {
          const curHourPrefix = String(cur.time || '').slice(0, 13);
          const idx = json.hourly.time.findIndex((t: string) => t.startsWith(curHourPrefix));
          if (idx >= 0 && typeof json.hourly.precipitation_probability[idx] === 'number') {
            precipProb = Math.round(json.hourly.precipitation_probability[idx]);
          }
        }

        const decoded = decodeWmoCode(cur.weather_code);
        const windDeg = typeof cur.wind_direction_10m === 'number' ? Math.round(cur.wind_direction_10m) : 270;
        const next: ViaWeatherSnapshot = {
          tempC: typeof cur.temperature_2m === 'number' ? Number(cur.temperature_2m.toFixed(1)) : 29.0,
          windKnots: typeof cur.wind_speed_10m === 'number' ? Math.round(cur.wind_speed_10m) : 8,
          windDirDeg: windDeg,
          windDirCompass: degToCompass(windDeg),
          precipProb,
          humidity: typeof cur.relative_humidity_2m === 'number' ? Math.round(cur.relative_humidity_2m) : 74,
          conditionLabel: decoded.label,
          conditionKind: decoded.kind,
          updatedAt: new Date().toISOString(),
          isLive: true,
        };

        if (!cancelled) {
          setWeather(next);
          try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(next));
          } catch {}
        }
      } catch {
        // Silently retain last known or fallback weather
      }
    };

    fetchWeather();
    const interval = setInterval(fetchWeather, refreshIntervalMs);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [refreshIntervalMs]);

  return weather;
}
