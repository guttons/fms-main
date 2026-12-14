import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar, Ship, TrendingUp, ArrowUpRight, ArrowDownRight, Download,
  CheckCircle2, Sparkles, RefreshCw, Info
} from 'lucide-react';
import { FlightLog, FuelType, PredictiveUpliftForecast, ShipmentData } from '../types';
import { serverTimeService } from '../services/serverTimeService';
import { supabaseService } from '../services/supabaseService';
import {
  getMarineDischargeRecords,
  MARINE_DISCHARGE_UPDATED_EVENT,
  NormalizedMarineDischarge,
} from '../utils/marineDischarges';

interface ExecutiveMultiYearComparisonProps {
  flightLogs: FlightLog[];
  shipments: ShipmentData[];
  getPredictiveUpliftForecast?: (
    startDateStr?: string,
    daysCount?: number,
    categoryFilter?: 'ALL' | 'INT' | 'DOM'
  ) => PredictiveUpliftForecast[];
}

interface ShipmentMarker {
  id: string;
  shipmentNo: string;
  shortLabel: string;
  vessel: string;
  volumeLiters: number;
  mt: number;
  tanks: string;
  status: 'COMPLETED' | 'CONFIRMED' | 'FORECAST';
}

const WEEKDAYS_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (n: number) => String(n).padStart(2, '0');

const toIsoDate = (y: number, mZeroBased: number, d: number): string =>
  `${y}-${pad2(mZeroBased + 1)}-${pad2(d)}`;

const parseIsoParts = (iso: string): { y: number; m: number; d: number } => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y: y || 2026, m: (m || 1) - 1, d: d || 1 };
};

const addDaysIso = (iso: string, offsetDays: number): string => {
  const { y, m, d } = parseIsoParts(iso);
  const dt = new Date(Date.UTC(y, m, d + offsetDays));
  return toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
};

const formatDisplayDate = (iso: string): string => {
  const { y, m, d } = parseIsoParts(iso);
  return `${pad2(d)}-${MONTHS_SHORT[m]}-${String(y).slice(-2)}`;
};

const formatRangeHeader = (startIso: string, endIso: string, year: number): string => {
  const s = parseIsoParts(startIso);
  const e = parseIsoParts(endIso);
  return `${pad2(s.d)} ${MONTHS_SHORT[s.m]} – ${pad2(e.d)} ${MONTHS_SHORT[e.m]} ${year}`;
};

const extractShortShipmentLabel = (shipmentNo: string): string => {
  const clean = (shipmentNo || '').trim();
  if (!clean) return 'SHP';
  // Match trailing "/18" or "/07" or "171 Delivery"
  const slashMatch = clean.match(/\/(\d+)$/);
  if (slashMatch) return `#${slashMatch[1]}`;
  const numMatch = clean.match(/\b(\d{1,4})\b/);
  if (numMatch) return `#${numMatch[1]}`;
  return clean.slice(0, 8).toUpperCase();
};

export const ExecutiveMultiYearComparison: React.FC<ExecutiveMultiYearComparisonProps> = ({
  flightLogs,
  shipments,
  getPredictiveUpliftForecast,
}) => {
  const todayIso = useMemo(() => serverTimeService.getServerDate(), []);
  const currentServerYear = useMemo(() => parseIsoParts(todayIso).y, [todayIso]);

  // Default to a 19-day window spanning 7 past days + today + 11 upcoming forecast days
  const [startDate, setStartDate] = useState<string>(() => addDaysIso(todayIso, -7));
  const [endDate, setEndDate] = useState<string>(() => addDaysIso(todayIso, 11));
  const [growthTargetPct, setGrowthTargetPct] = useState<number>(10);

  const [bqDailyTotals, setBqDailyTotals] = useState<Record<string, number>>({});
  const [isLoadingLogs, setIsLoadingLogs] = useState<boolean>(false);
  const [marineDischarges, setMarineDischarges] = useState<NormalizedMarineDischarge[]>(() =>
    getMarineDischargeRecords()
  );
  const [hoveredDelivery, setHoveredDelivery] = useState<{
    shipments: ShipmentMarker[];
    displayDate: string;
    rect: DOMRect;
  } | null>(null);

  useEffect(() => {
    if (!hoveredDelivery) return;
    const clear = () => setHoveredDelivery(null);
    window.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
    };
  }, [hoveredDelivery]);

  // Live sync whenever Marine Oversight logs a new discharge
  useEffect(() => {
    const syncDischarges = () => setMarineDischarges(getMarineDischargeRecords());
    syncDischarges();
    window.addEventListener(MARINE_DISCHARGE_UPDATED_EVENT, syncDischarges);
    window.addEventListener('storage', syncDischarges);
    return () => {
      window.removeEventListener(MARINE_DISCHARGE_UPDATED_EVENT, syncDischarges);
      window.removeEventListener('storage', syncDischarges);
    };
  }, []);

  // Build normalized ordered date list (capped to 62 days so table stays crisp & fast)
  const rangeDates = useMemo(() => {
    const startParts = parseIsoParts(startDate);
    const endParts = parseIsoParts(endDate);
    const startUtc = Date.UTC(startParts.y, startParts.m, startParts.d);
    const endUtc = Date.UTC(endParts.y, endParts.m, endParts.d);
    const rawDays = Math.max(0, Math.round((endUtc - startUtc) / 86400000));
    const cappedDays = Math.min(rawDays, 61);

    const list: string[] = [];
    for (let i = 0; i <= cappedDays; i++) {
      list.push(addDaysIso(startDate, i));
    }
    return list;
  }, [startDate, endDate]);

  const targetYear = useMemo(() => parseIsoParts(startDate).y, [startDate]);
  const years = useMemo(
    () => [targetYear - 5, targetYear - 4, targetYear - 3, targetYear - 2, targetYear - 1, targetYear],
    [targetYear]
  );

  // Build list of all past/today ISO dates across all 6 years + last 30 days (for forecast baseline)
  const datesToFetch = useMemo(() => {
    const set = new Set<string>();
    const startParts = parseIsoParts(startDate);
    for (const yr of years) {
      for (let idx = 0; idx < rangeDates.length; idx++) {
        const dt = new Date(Date.UTC(yr, startParts.m, startParts.d + idx));
        const iso = toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
        if (iso <= todayIso) set.add(iso);
      }
    }
    // Also fetch recent 30 days so future forecast fallback uses real recent daily average
    for (let i = 1; i <= 30; i++) {
      set.add(addDaysIso(todayIso, -i));
    }
    return Array.from(set).sort();
  }, [startDate, rangeDates.length, years, todayIso]);

  // Fetch 100% real Jet A-1 sales totals from BigQuery Log History
  useEffect(() => {
    let cancelled = false;
    setIsLoadingLogs(true);
    supabaseService
      .getDailyJetSalesForDates(datesToFetch)
      .then(({ dailyTotals }) => {
        if (!cancelled) {
          setBqDailyTotals((prev) => ({ ...prev, ...dailyTotals }));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingLogs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [datesToFetch]);

  // Merge BigQuery historical totals with live in-memory flightLogs (strictly Jet A-1 sales, no bridging/filling station)
  const realJetSalesByDate = useMemo(() => {
    const map: Record<string, number> = { ...bqDailyTotals };
    const localMap: Record<string, number> = {};
    for (const log of flightLogs || []) {
      if (log.logType === 'FILLING_STATION' || log.logType === 'BRIDGING') continue;
      if (log.status && log.status !== 'COMPLETED') continue;
      const d = (log.operationalDate || log.created_at || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const vol = Number(log.volume || 0);
      if (vol > 0) {
        localMap[d] = (localMap[d] || 0) + vol;
      }
    }
    for (const [d, vol] of Object.entries(localMap)) {
      map[d] = Math.max(map[d] || 0, Math.round(vol));
    }
    return map;
  }, [bqDailyTotals, flightLogs]);

  // Real recent 30-day average (only from real recorded days with >0 sales) for future forecast fallback
  const recentRealDailyAvg = useMemo(() => {
    const vals: number[] = [];
    for (let i = 1; i <= 30; i++) {
      const v = realJetSalesByDate[addDaysIso(todayIso, -i)] || 0;
      if (v > 0) vals.push(v);
    }
    if (vals.length === 0) return 0;
    return Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
  }, [realJetSalesByDate, todayIso]);

  // Build map of real Marine Oversight completed discharges + upcoming planned shipments keyed by YYYY-MM-DD
  const shipmentsByDate = useMemo(() => {
    const map: Record<string, ShipmentMarker[]> = {};
    const pushMarker = (iso: string, marker: ShipmentMarker) => {
      if (!iso) return;
      if (!map[iso]) map[iso] = [];
      if (!map[iso].some((m) => m.shipmentNo === marker.shipmentNo && m.vessel === marker.vessel)) {
        map[iso].push(marker);
      }
    };

    // 1. Real completed Jet A-1 tanker discharges entered via Marine Oversight
    for (const d of marineDischarges) {
      if (d.product !== FuelType.JET_A1 && d.reportType !== 'JETA1') continue;
      if (!d.date) continue;
      pushMarker(d.date, {
        id: `disc-${d.id}`,
        shipmentNo: d.shipmentNo,
        shortLabel: extractShortShipmentLabel(d.shipmentNo),
        vessel: d.vesselName,
        volumeLiters: d.volume15Liters || d.observedLiters,
        mt: d.quantityMt,
        tanks: d.tanksLabel,
        status: 'COMPLETED',
      });
    }

    // 2. Upcoming planned/confirmed non-cancelled shipments from Executive Shipment Forecast (future dates only)
    for (const s of shipments || []) {
      if (s.isCancelled) continue;
      const iso = (s.arrivalDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso < todayIso) continue;
      const mt = Math.round(Number(s.orderQtyMt || 0));
      pushMarker(iso, {
        id: `shp-${s.id}`,
        shipmentNo: s.shipmentNumber || 'Planned Delivery',
        shortLabel: extractShortShipmentLabel(s.shipmentNumber || ''),
        vessel: (s.vessel || 'TBA').toUpperCase(),
        volumeLiters: Math.round(mt * 1270),
        mt,
        tanks: 'NFF Bulk Farm',
        status: s.isConfirmed ? 'CONFIRMED' : 'FORECAST',
      });
    }

    return map;
  }, [marineDischarges, shipments, todayIso]);

  // Pull schedule-calibrated predictive uplift forecast for future dates in range
  const predictiveByDate = useMemo(() => {
    const map: Record<string, number> = {};
    if (!getPredictiveUpliftForecast || rangeDates.length === 0) return map;
    try {
      const futureStart = rangeDates.find((d) => d >= todayIso);
      if (!futureStart) return map;
      const futureDaysCount = rangeDates.filter((d) => d >= futureStart).length;
      if (futureDaysCount <= 0) return map;
      const predictions = getPredictiveUpliftForecast(futureStart, futureDaysCount, 'ALL');
      for (const p of predictions || []) {
        const total = Number(p.blendedEstimateUplift || 0);
        if (p.date && total > 0) {
          map[p.date] = Math.round(total);
        }
      }
    } catch {
      // ignore forecast helper error
    }
    return map;
  }, [getPredictiveUpliftForecast, rangeDates, todayIso]);

  // Build rows strictly from real log history (and real-data-driven forecasts for upcoming future dates only)
  const comparisonRows = useMemo(() => {
    const startParts = parseIsoParts(startDate);

    return rangeDates.map((targetIso, dayOffset) => {
      const cellsByYear: Record<
        number,
        {
          iso: string;
          displayDate: string;
          weekday: string;
          volume: number | null;
          source: 'ACTUAL' | 'LIVE' | 'FCST' | 'NONE';
          shipments: ShipmentMarker[];
        }
      > = {};

      for (const yr of years) {
        const dt = new Date(Date.UTC(yr, startParts.m, startParts.d + dayOffset));
        const iso = toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
        const weekday = WEEKDAYS_SHORT[dt.getUTCDay()];
        const displayDate = formatDisplayDate(iso);
        const dayShipments = shipmentsByDate[iso] || [];
        const realVol = realJetSalesByDate[iso] || 0;

        if (iso < todayIso) {
          // Closed past day: strictly real Log History data (null if no logs recorded)
          cellsByYear[yr] = {
            iso,
            displayDate,
            weekday,
            volume: realVol > 0 ? realVol : null,
            source: realVol > 0 ? 'ACTUAL' : 'NONE',
            shipments: dayShipments,
          };
        } else if (iso === todayIso) {
          // Today: show live actuals if logged; otherwise show today's forecast until logs arrive
          if (realVol > 0) {
            cellsByYear[yr] = {
              iso,
              displayDate,
              weekday,
              volume: realVol,
              source: 'LIVE',
              shipments: dayShipments,
            };
          } else {
            const prevYrReal = cellsByYear[yr - 1]?.volume || 0;
            const schedVol = predictiveByDate[iso] || 0;
            const fcst =
              schedVol > 0
                ? schedVol
                : prevYrReal > 0
                ? Math.round((prevYrReal * (1 + growthTargetPct / 100)) / 1000) * 1000
                : recentRealDailyAvg > 0
                ? Math.round(recentRealDailyAvg / 1000) * 1000
                : null;
            cellsByYear[yr] = {
              iso,
              displayDate,
              weekday,
              volume: fcst,
              source: fcst !== null ? 'FCST' : 'NONE',
              shipments: dayShipments,
            };
          }
        } else {
          // Future day (> todayIso): forecast derived purely from active schedules or real historical data
          const prevYrReal = cellsByYear[yr - 1]?.volume || 0;
          const schedVol = predictiveByDate[iso] || 0;
          let fcst: number | null = null;
          if (schedVol > 0 && prevYrReal > 0) {
            const trendFromPrev = prevYrReal * (1 + growthTargetPct / 100);
            fcst = Math.round((schedVol * 0.5 + trendFromPrev * 0.5) / 1000) * 1000;
          } else if (schedVol > 0) {
            fcst = Math.round(schedVol / 1000) * 1000;
          } else if (prevYrReal > 0) {
            fcst = Math.round((prevYrReal * (1 + growthTargetPct / 100)) / 1000) * 1000;
          } else if (recentRealDailyAvg > 0) {
            fcst = Math.round((recentRealDailyAvg * (1 + growthTargetPct / 100)) / 1000) * 1000;
          }

          cellsByYear[yr] = {
            iso,
            displayDate,
            weekday,
            volume: fcst,
            source: fcst !== null ? 'FCST' : 'NONE',
            shipments: dayShipments,
          };
        }
      }

      return { targetIso, cellsByYear };
    });
  }, [
    rangeDates,
    startDate,
    years,
    realJetSalesByDate,
    predictiveByDate,
    shipmentsByDate,
    todayIso,
    growthTargetPct,
    recentRealDailyAvg,
  ]);

  // Totals, Daily Averages (over days with data), and Active Day Count per year
  const summaryByYear = useMemo(() => {
    const stats: Record<number, { total: number; avg: number; activeDays: number }> = {};
    for (const yr of years) {
      let total = 0;
      let activeDays = 0;
      for (const r of comparisonRows) {
        const v = r.cellsByYear[yr]?.volume;
        if (v !== null && v > 0) {
          total += v;
          activeDays += 1;
        }
      }
      stats[yr] = {
        total,
        avg: activeDays > 0 ? Math.round(total / activeDays) : 0,
        activeDays,
      };
    }
    return stats;
  }, [comparisonRows, years]);

  const targetSummary = summaryByYear[targetYear] || { total: 0, avg: 0, activeDays: 0 };
  const prevYear = targetYear - 1;
  const prevYearSummary = summaryByYear[prevYear] || { total: 0, avg: 0, activeDays: 0 };
  const benchmarkTotal = Math.round(prevYearSummary.total * (1 + growthTargetPct / 100));
  const benchmarkAvg = Math.round(prevYearSummary.avg * (1 + growthTargetPct / 100));
  const yoyVariancePct =
    prevYearSummary.avg > 0 && targetSummary.avg > 0
      ? Number((((targetSummary.avg - prevYearSummary.avg) / prevYearSummary.avg) * 100).toFixed(1))
      : null;

  const actualDayCount = comparisonRows.filter(
    (r) => r.cellsByYear[targetYear]?.source === 'ACTUAL' || r.cellsByYear[targetYear]?.source === 'LIVE'
  ).length;
  const forecastDayCount = comparisonRows.filter(
    (r) => r.cellsByYear[targetYear]?.source === 'FCST'
  ).length;

  const rangeShipments = useMemo(() => {
    const list: { date: string; marker: ShipmentMarker }[] = [];
    for (const r of comparisonRows) {
      for (const m of r.cellsByYear[targetYear]?.shipments || []) {
        list.push({ date: r.targetIso, marker: m });
      }
    }
    return list;
  }, [comparisonRows, targetYear]);

  const applyPreset = (preset: 'current' | 'julAug' | 'augSep' | 'next19' | 'month') => {
    if (preset === 'current') {
      setStartDate(addDaysIso(todayIso, -7));
      setEndDate(addDaysIso(todayIso, 11));
    } else if (preset === 'julAug') {
      setStartDate(`${currentServerYear}-07-29`);
      setEndDate(`${currentServerYear}-08-16`);
    } else if (preset === 'augSep') {
      setStartDate(`${currentServerYear}-08-17`);
      setEndDate(`${currentServerYear}-09-04`);
    } else if (preset === 'next19') {
      setStartDate(todayIso);
      setEndDate(addDaysIso(todayIso, 18));
    } else if (preset === 'month') {
      const p = parseIsoParts(todayIso);
      const lastDay = new Date(Date.UTC(p.y, p.m + 1, 0)).getUTCDate();
      setStartDate(toIsoDate(p.y, p.m, 1));
      setEndDate(toIsoDate(p.y, p.m, lastDay));
    }
  };

  const handleExportCSV = () => {
    const headers: string[] = [];
    for (const yr of years) {
      headers.push(`${yr} Day`, `${yr} Date`, `${yr} Sales (L)`);
    }
    headers.push(`${targetYear} Source`, `${targetYear} Deliveries`);

    const rows = comparisonRows.map((row) => {
      const cols: string[] = [];
      for (const yr of years) {
        const cell = row.cellsByYear[yr];
        cols.push(cell.weekday, cell.displayDate, cell.volume !== null ? String(cell.volume) : '');
      }
      const targetCell = row.cellsByYear[targetYear];
      cols.push(targetCell.source);
      cols.push(
        targetCell.shipments
          .map((s) => `${s.shipmentNo} ${s.vessel} (${s.volumeLiters.toLocaleString()} L / ${s.mt.toFixed(1)} MT ${s.status})`)
          .join(' | ')
      );
      return cols.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',');
    });

    const totalCols: string[] = [];
    const avgCols: string[] = [];
    for (const yr of years) {
      totalCols.push('TOTAL', '', String(summaryByYear[yr].total));
      avgCols.push('DAILY AVG', '', String(summaryByYear[yr].avg));
    }
    totalCols.push(`${comparisonRows.length} Days`, '');
    avgCols.push(yoyVariancePct !== null ? `YoY ${yoyVariancePct >= 0 ? '+' : ''}${yoyVariancePct}%` : '', '');

    const csv = [headers.join(','), ...rows, totalCols.join(','), avgCols.join(',')].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FMS_MultiYear_JetA1_Sales_${startDate}_to_${endDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Controls & Preset Toolbar */}
      <div className="card-premium p-5 lg:p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-outline/40 pb-5">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
                Multi-Year Jet A-1 Sales Comparison
              </span>
              {isLoadingLogs && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/25 text-[11px] font-bold">
                  <RefreshCw className="w-3 h-3 animate-spin" /> Syncing Log History...
                </span>
              )}
            </div>
            <h3 className="text-lg lg:text-xl font-black text-on-surface mt-1 flex items-center gap-2.5">
              <TrendingUp className="w-5 h-5 text-primary" />
              {formatRangeHeader(startDate, endDate, targetYear)} vs Previous 5 Years
            </h3>
            <p className="text-xs lg:text-sm text-on-surface-dim mt-1">
              Calculated directly from Jet A-1 Log History across all years. Upcoming dates show forecasted figures that automatically replace with actuals once each day completes.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-on-surface-dim mb-1">
                From Date
              </label>
              <div className="relative flex items-center bg-surface-dim border border-outline rounded-xl px-3 py-2">
                <Calendar className="w-4 h-4 text-primary mr-2 shrink-0 pointer-events-none" />
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setStartDate(val);
                    if (val > endDate) setEndDate(addDaysIso(val, 18));
                  }}
                  onClick={(e) => {
                    try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {}
                  }}
                  className="bg-transparent text-xs lg:text-sm font-mono font-bold text-on-surface outline-none cursor-pointer"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-on-surface-dim mb-1">
                To Date
              </label>
              <div className="relative flex items-center bg-surface-dim border border-outline rounded-xl px-3 py-2">
                <Calendar className="w-4 h-4 text-primary mr-2 shrink-0 pointer-events-none" />
                <input
                  type="date"
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  onClick={(e) => {
                    try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {}
                  }}
                  className="bg-transparent text-xs lg:text-sm font-mono font-bold text-on-surface outline-none cursor-pointer"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-on-surface-dim mb-1">
                YoY Growth Benchmark
              </label>
              <select
                value={growthTargetPct}
                onChange={(e) => setGrowthTargetPct(Number(e.target.value))}
                className="bg-surface-dim border border-outline rounded-xl px-3 py-2.5 text-xs lg:text-sm font-mono font-bold text-on-surface outline-none focus:border-primary cursor-pointer"
              >
                <option value={0}>0% (Flat vs {prevYear})</option>
                <option value={5}>+5% vs {prevYear}</option>
                <option value={8}>+8% vs {prevYear}</option>
                <option value={10}>+10% vs {prevYear}</option>
                <option value={12}>+12% vs {prevYear}</option>
                <option value={15}>+15% vs {prevYear}</option>
              </select>
            </div>

            <button
              type="button"
              onClick={handleExportCSV}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary/10 border border-primary/25 text-primary hover-kinetic-gradient text-xs lg:text-sm font-bold transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export CSV
            </button>
          </div>
        </div>

        {/* Quick Range Presets */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-on-surface-dim mr-1">
              Quick Ranges:
            </span>
            {[
              { id: 'current' as const, label: 'Current 19-Day Window' },
              { id: 'julAug' as const, label: '29 Jul – 16 Aug' },
              { id: 'augSep' as const, label: '17 Aug – 04 Sep' },
              { id: 'next19' as const, label: 'Next 19 Days (Forecast)' },
              { id: 'month' as const, label: 'Full Current Month' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface-dim hover:text-on-surface hover:border-primary/40 transition-colors"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-on-surface-dim">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> Actual (Log History)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-500" /> Live Today
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" /> Forecasted
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Ship className="w-3.5 h-3.5 text-emerald-500" /> Hover for Delivery Details
            </span>
          </div>
        </div>

        {/* Executive Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-amber-500/[0.08] border border-amber-500/30">
            <div className="text-xs font-bold uppercase tracking-wider text-amber-500">
              {targetYear} Range Total ({comparisonRows.length} Days)
            </div>
            <div className="text-2xl lg:text-3xl font-black font-mono text-on-surface mt-1">
              {targetSummary.total > 0 ? targetSummary.total.toLocaleString() : '—'}{' '}
              {targetSummary.total > 0 && <span className="text-sm font-bold text-on-surface-dim">L</span>}
            </div>
            <div className="text-xs text-on-surface-dim mt-1.5 font-mono">
              {actualDayCount}d Actual/Live · {forecastDayCount}d Forecast
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-surface-dim/70 border border-outline">
            <div className="text-xs font-bold uppercase tracking-wider text-on-surface-dim">
              {targetYear} Daily Average
            </div>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <div className="text-2xl lg:text-3xl font-black font-mono text-on-surface">
                {targetSummary.avg > 0 ? targetSummary.avg.toLocaleString() : '—'}{' '}
                {targetSummary.avg > 0 && <span className="text-sm font-bold text-on-surface-dim">L/d</span>}
              </div>
              {yoyVariancePct !== null && (
                <span
                  className={`inline-flex items-center gap-0.5 text-xs font-mono font-black px-2 py-0.5 rounded-full ${
                    yoyVariancePct >= 0
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : 'bg-error/15 text-error'
                  }`}
                >
                  {yoyVariancePct >= 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                  {yoyVariancePct >= 0 ? '+' : ''}{yoyVariancePct}% vs {prevYear}
                </span>
              )}
            </div>
            <div className="text-xs text-on-surface-dim mt-1.5 font-mono">
              {prevYear} Avg: {prevYearSummary.avg > 0 ? `${prevYearSummary.avg.toLocaleString()} L/d` : 'No logs'}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-cyan-500/[0.08] border border-cyan-500/30">
            <div className="text-xs font-bold uppercase tracking-wider text-cyan-500">
              {prevYear} +{growthTargetPct}% Benchmark
            </div>
            <div className="text-2xl lg:text-3xl font-black font-mono text-on-surface mt-1">
              {benchmarkTotal > 0 ? benchmarkTotal.toLocaleString() : '—'}{' '}
              {benchmarkTotal > 0 && <span className="text-sm font-bold text-on-surface-dim">L</span>}
            </div>
            <div className="text-xs text-cyan-500 font-mono font-bold mt-1.5">
              {benchmarkAvg > 0 ? `Target Daily Avg: ${benchmarkAvg.toLocaleString()} L/d` : `No ${prevYear} sales in range`}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-surface-dim/70 border border-outline">
            <div className="text-xs font-bold uppercase tracking-wider text-on-surface-dim flex items-center justify-between">
              <span>Deliveries in {targetYear} Range</span>
              <Ship className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl lg:text-3xl font-black font-mono text-primary mt-1">
              {rangeShipments.length}{' '}
              <span className="text-sm font-bold text-on-surface-dim">
                {rangeShipments.length === 1 ? 'Delivery' : 'Deliveries'}
              </span>
            </div>
            <div className="text-xs text-on-surface-dim mt-1.5 truncate font-mono">
              {rangeShipments.length > 0
                ? rangeShipments
                    .map((s) => `${s.marker.vessel} (${s.marker.volumeLiters.toLocaleString()} L)`)
                    .join(' · ')
                : 'No deliveries recorded or scheduled in range'}
            </div>
          </div>
        </div>
      </div>

      {/* Multi-Year Side-by-Side Comparison Matrix (6 Years, No Separate Shipments Column — Inline Hover Badges) */}
      <div className="card-premium p-3 sm:p-5 lg:p-6 overflow-visible space-y-4">
        <div className="overflow-x-auto custom-scrollbar border border-outline rounded-2xl bg-surface-dim/20">
          <table className="w-full border-collapse text-left min-w-[1060px]">
            <thead>
              <tr className="bg-surface-dim border-b border-outline">
                {years.map((yr, idx) => {
                  const isTarget = yr === targetYear;
                  return (
                    <th
                      key={yr}
                      colSpan={2}
                      className={`px-3 py-3 text-center text-xs lg:text-sm font-black uppercase tracking-wider border-r border-outline/60 last:border-r-0 ${
                        isTarget
                          ? 'bg-amber-500/15 text-amber-500 border-l-2 border-l-amber-500/50'
                          : idx % 2 === 0
                          ? 'bg-primary/[0.06] text-on-surface'
                          : 'bg-emerald-500/[0.06] text-on-surface'
                      }`}
                    >
                      <div className="flex flex-col items-center">
                        <span>{yr}</span>
                        <span className="text-[11px] font-semibold opacity-75 normal-case tracking-normal mt-0.5">
                          {formatRangeHeader(startDate, endDate, yr)}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
              <tr className="bg-surface-dim/60 border-b border-outline text-[11px] font-bold uppercase tracking-wider text-on-surface-dim">
                {years.map((yr) => {
                  const isTarget = yr === targetYear;
                  return (
                    <React.Fragment key={`sub-${yr}`}>
                      <th
                        className={`px-2.5 py-2 border-r border-outline/30 ${
                          isTarget ? 'bg-amber-500/10 text-amber-500 border-l-2 border-l-amber-500/50' : ''
                        }`}
                      >
                        Day / Date
                      </th>
                      <th
                        className={`px-2.5 py-2 text-right border-r border-outline/60 last:border-r-0 ${
                          isTarget ? 'bg-amber-500/10 text-amber-500' : ''
                        }`}
                      >
                        Sales (L)
                      </th>
                    </React.Fragment>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-outline/40 text-xs lg:text-sm">
              {comparisonRows.map((row) => {
                const isTodayRow = row.targetIso === todayIso;
                return (
                  <tr
                    key={row.targetIso}
                    className={`transition-colors hover:bg-surface-dim/50 ${
                      isTodayRow ? 'ring-1 ring-inset ring-primary/50 bg-primary/[0.04]' : ''
                    }`}
                  >
                    {years.map((yr, idx) => {
                      const cell = row.cellsByYear[yr];
                      const isTarget = yr === targetYear;
                      const isWeekend = cell.weekday === 'FRI' || cell.weekday === 'SAT' || cell.weekday === 'SUN';
                      const hasShipments = cell.shipments.length > 0;

                      return (
                        <React.Fragment key={`${row.targetIso}-${yr}`}>
                          <td
                            className={`px-2.5 py-2.5 border-r border-outline/25 whitespace-nowrap ${
                              isTarget
                                ? 'bg-amber-500/[0.08] border-l-2 border-l-amber-500/50'
                                : idx % 2 === 0
                                ? 'bg-primary/[0.02]'
                                : 'bg-emerald-500/[0.02]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[11px] font-bold uppercase ${
                                  isTodayRow && isTarget
                                    ? 'text-primary'
                                    : isWeekend
                                    ? 'text-on-surface'
                                    : 'text-on-surface-dim'
                                }`}
                              >
                                {cell.weekday}
                              </span>
                              <span className="font-mono text-xs font-semibold text-on-surface">
                                {cell.displayDate}
                              </span>
                            </div>
                          </td>
                          <td
                            className={`px-2.5 py-2.5 text-right font-mono border-r border-outline/60 last:border-r-0 whitespace-nowrap ${
                              isTarget
                                ? 'bg-amber-500/[0.11] font-black text-on-surface'
                                : idx % 2 === 0
                                ? 'bg-primary/[0.03] font-semibold text-on-surface'
                                : 'bg-emerald-500/[0.03] font-semibold text-on-surface'
                            }`}
                          >
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Inline Delivery Indicator with Portal Hover Details Popover */}
                              {hasShipments && (
                                <div
                                  className="relative group/ship inline-flex items-center outline-none"
                                  tabIndex={0}
                                  onMouseEnter={(e) =>
                                    setHoveredDelivery({
                                      shipments: cell.shipments,
                                      displayDate: cell.displayDate,
                                      rect: e.currentTarget.getBoundingClientRect(),
                                    })
                                  }
                                  onMouseLeave={() => setHoveredDelivery(null)}
                                  onFocus={(e) =>
                                    setHoveredDelivery({
                                      shipments: cell.shipments,
                                      displayDate: cell.displayDate,
                                      rect: e.currentTarget.getBoundingClientRect(),
                                    })
                                  }
                                  onBlur={() => setHoveredDelivery(null)}
                                >
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-black border cursor-help transition-transform group-hover/ship:scale-105 ${
                                      cell.shipments[0].status === 'COMPLETED'
                                        ? 'bg-emerald-500/20 text-emerald-500 border-emerald-500/35'
                                        : cell.shipments[0].status === 'CONFIRMED'
                                        ? 'bg-primary/20 text-primary border-primary/35'
                                        : 'bg-amber-500/20 text-amber-500 border-amber-500/35'
                                    }`}
                                  >
                                    <Ship className="w-3 h-3 shrink-0" />
                                    {cell.shipments.length > 1 ? `×${cell.shipments.length}` : cell.shipments[0].shortLabel}
                                  </span>
                                </div>
                              )}

                              {cell.volume !== null ? (
                                <span>{cell.volume.toLocaleString()}</span>
                              ) : (
                                <span className="text-on-surface-dim opacity-35 font-normal">—</span>
                              )}

                              {isTarget && cell.source !== 'NONE' && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${
                                    cell.source === 'ACTUAL'
                                      ? 'bg-emerald-500/20 text-emerald-500'
                                      : cell.source === 'LIVE'
                                      ? 'bg-sky-500/20 text-sky-500'
                                      : 'bg-amber-500/20 text-amber-500'
                                  }`}
                                >
                                  {cell.source === 'ACTUAL' ? 'ACT' : cell.source === 'LIVE' ? 'LIVE' : 'FCST'}
                                </span>
                              )}
                            </div>
                          </td>
                        </React.Fragment>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>

            {/* Summary Footer Rows: Range Total, Daily Average, Logged Days */}
            <tfoot className="border-t-2 border-outline bg-surface">
              {/* Row 1: Range Total */}
              <tr className="border-b border-outline/50">
                {years.map((yr) => {
                  const isTarget = yr === targetYear;
                  const isPrev = yr === prevYear;
                  return (
                    <React.Fragment key={`tot-${yr}`}>
                      <td
                        className={`px-2.5 py-3 text-xs font-black uppercase tracking-wider border-r border-outline/25 ${
                          isTarget
                            ? 'bg-amber-500/15 text-amber-500 border-l-2 border-l-amber-500/50'
                            : isPrev && benchmarkTotal > 0
                            ? 'bg-cyan-500/15 text-cyan-500'
                            : 'text-on-surface-dim'
                        }`}
                      >
                        {isPrev && benchmarkTotal > 0
                          ? `+${growthTargetPct}% Ref: ${benchmarkTotal.toLocaleString()}`
                          : 'Range Total'}
                      </td>
                      <td
                        className={`px-2.5 py-3 text-right font-mono text-sm lg:text-base font-black border-r border-outline/60 last:border-r-0 whitespace-nowrap ${
                          isTarget ? 'bg-amber-500/15 text-on-surface' : 'text-on-surface'
                        }`}
                      >
                        {summaryByYear[yr].total > 0 ? summaryByYear[yr].total.toLocaleString() : '—'}
                      </td>
                    </React.Fragment>
                  );
                })}
              </tr>

              {/* Row 2: Daily Average */}
              <tr className="border-b border-outline/50">
                {years.map((yr) => {
                  const isTarget = yr === targetYear;
                  const isPrev = yr === prevYear;
                  return (
                    <React.Fragment key={`avg-${yr}`}>
                      <td
                        className={`px-2.5 py-2.5 text-xs font-black uppercase tracking-wider border-r border-outline/25 ${
                          isTarget
                            ? 'bg-amber-500/10 text-amber-500 border-l-2 border-l-amber-500/50'
                            : isPrev && benchmarkAvg > 0
                            ? 'bg-cyan-500/10 text-cyan-500'
                            : 'text-on-surface-dim'
                        }`}
                      >
                        {isPrev && benchmarkAvg > 0
                          ? `Target Avg: ${benchmarkAvg.toLocaleString()}`
                          : 'Daily Avg'}
                      </td>
                      <td
                        className={`px-2.5 py-2.5 text-right font-mono text-sm font-black border-r border-outline/60 last:border-r-0 whitespace-nowrap ${
                          isTarget ? 'bg-amber-500/10 text-error' : 'text-error'
                        }`}
                      >
                        {summaryByYear[yr].avg > 0 ? summaryByYear[yr].avg.toLocaleString() : '—'}
                      </td>
                    </React.Fragment>
                  );
                })}
              </tr>

              {/* Row 3: Days with Data */}
              <tr>
                {years.map((yr) => {
                  const isTarget = yr === targetYear;
                  const active = summaryByYear[yr].activeDays;
                  return (
                    <React.Fragment key={`days-${yr}`}>
                      <td
                        className={`px-2.5 py-2 text-xs font-bold uppercase text-on-surface-dim border-r border-outline/25 ${
                          isTarget ? 'bg-amber-500/[0.06] border-l-2 border-l-amber-500/50' : ''
                        }`}
                      >
                        Days
                      </td>
                      <td
                        className={`px-2.5 py-2 text-right font-mono text-xs lg:text-sm font-black text-on-surface-dim border-r border-outline/60 last:border-r-0 ${
                          isTarget ? 'bg-amber-500/[0.06] text-on-surface' : ''
                        }`}
                      >
                        {active === comparisonRows.length ? active : `${active} / ${comparisonRows.length}`}
                      </td>
                    </React.Fragment>
                  );
                })}
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-dim px-1">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-primary shrink-0" />
            <span>
              All historical figures are aggregated live from Jet A-1 Log History (Into-Plane, Seaplane &amp; Marine Loading). Hover any delivery icon to inspect Marine Oversight receipt or planned shipment details.
            </span>
          </div>
          <span className="font-mono font-bold text-on-surface">
            Today (MVT): {todayIso}
          </span>
        </div>
      </div>

      {/* Viewport-Safe Portal Hover Popover for Shipment Delivery Details */}
      {hoveredDelivery &&
        createPortal(
          (() => {
            const POPOVER_W = 288;
            const MARGIN = 12;
            const GAP = 10;
            const estHeight = 84 + hoveredDelivery.shipments.length * 108;
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
            const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

            const centeredLeft =
              hoveredDelivery.rect.left + hoveredDelivery.rect.width / 2 - POPOVER_W / 2;
            const left = Math.max(MARGIN, Math.min(centeredLeft, vw - POPOVER_W - MARGIN));

            const spaceAbove = hoveredDelivery.rect.top - GAP - MARGIN;
            const spaceBelow = vh - hoveredDelivery.rect.bottom - GAP - MARGIN;
            const showAbove = spaceAbove >= estHeight || spaceAbove >= spaceBelow;
            const posStyle: React.CSSProperties = showAbove
              ? {
                  left,
                  bottom: vh - hoveredDelivery.rect.top + GAP,
                  maxHeight: Math.max(120, spaceAbove),
                }
              : {
                  left,
                  top: hoveredDelivery.rect.bottom + GAP,
                  maxHeight: Math.max(120, spaceBelow),
                };

            return (
              <div
                style={posStyle}
                className="fixed w-72 overflow-y-auto p-3.5 rounded-2xl bg-surface-container border border-outline shadow-premium text-left font-sans pointer-events-none z-[9999] space-y-2.5 animate-in fade-in duration-150"
              >
                <div className="text-[11px] font-black uppercase tracking-wider text-primary flex items-center justify-between border-b border-outline/50 pb-1.5">
                  <span className="flex items-center gap-1.5">
                    <Ship className="w-3.5 h-3.5" />
                    Shipment Delivery ({hoveredDelivery.displayDate})
                  </span>
                </div>
                {hoveredDelivery.shipments.map((m) => (
                  <div key={m.id} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-on-surface truncate">{m.vessel}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase shrink-0 ${
                          m.status === 'COMPLETED'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : m.status === 'CONFIRMED'
                            ? 'bg-primary/15 text-primary'
                            : 'bg-amber-500/15 text-amber-500'
                        }`}
                      >
                        {m.status}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-primary font-bold truncate">
                      {m.shipmentNo}
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono">
                      <div>
                        <span className="block text-[10px] text-on-surface-dim uppercase font-sans font-bold">Volume</span>
                        <span className="font-black text-on-surface">{m.volumeLiters.toLocaleString()} L</span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[10px] text-on-surface-dim uppercase font-sans font-bold">Quantity</span>
                        <span className="font-bold text-on-surface">{m.mt.toLocaleString(undefined, { maximumFractionDigits: 1 })} MT</span>
                      </div>
                    </div>
                    <div className="text-[11px] text-on-surface-dim pt-0.5">
                      Tanks: <strong className="text-on-surface font-mono">{m.tanks}</strong>
                    </div>
                  </div>
                ))}
              </div>
            );
          })(),
          document.body
        )}
    </div>
  );
};
