/**
 * mlAnalytics.ts — Statistical & Machine Learning Analytics Toolkit for MACL FMS
 *
 * Implements:
 *  - Full empirical distribution stats (mean, median, stdDev, P10/P25/P50/P75/P90, IQR, CV%)
 *  - Ordinary Least Squares (OLS) linear regression trend & horizon forecasting with R² & 80% prediction interval
 *  - Exponentially Weighted Moving Average (EWMA) next-step forecasting
 *  - Robust Modified Z-Score (MAD) anomaly detection
 *  - Jet A-1 bulk tank runway & shipment sufficiency projection
 */

import { Tank, ShipmentData, FuelType } from '../types';

export interface DistributionStats {
  count: number;
  sum: number;
  mean: number;
  median: number;
  stdDev: number;
  min: number;
  max: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  iqr: number;
  cvPct: number; // Coefficient of Variation (%)
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1] !== undefined ? sorted[base + 1] : sorted[base];
  return Math.round(sorted[base] + rest * (next - sorted[base]));
}

export function computeDistributionStats(values: number[]): DistributionStats {
  const clean = values.filter(v => Number.isFinite(v) && v >= 0);
  const n = clean.length;
  if (n === 0) {
    return {
      count: 0, sum: 0, mean: 0, median: 0, stdDev: 0,
      min: 0, max: 0, p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, iqr: 0, cvPct: 0,
    };
  }
  const sorted = [...clean].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = sum / n;
  const variance = n > 1
    ? sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (n - 1)
    : 0;
  const stdDev = Math.sqrt(variance);
  const p10 = quantile(sorted, 0.1);
  const p25 = quantile(sorted, 0.25);
  const p50 = quantile(sorted, 0.5);
  const p75 = quantile(sorted, 0.75);
  const p90 = quantile(sorted, 0.9);
  const cvPct = mean > 0 ? Math.round((stdDev / mean) * 1000) / 10 : 0;

  return {
    count: n,
    sum: Math.round(sum),
    mean: Math.round(mean),
    median: p50,
    stdDev: Math.round(stdDev),
    min: Math.round(sorted[0]),
    max: Math.round(sorted[n - 1]),
    p10,
    p25,
    p50,
    p75,
    p90,
    iqr: Math.max(0, p75 - p25),
    cvPct,
  };
}

export interface RegressionForecast {
  slope: number;
  intercept: number;
  rSquared: number;
  trend: 'RISING' | 'FALLING' | 'STABLE';
  nextPrediction: number;
  intervalLow80: number;
  intervalHigh80: number;
  horizonPredictions: number[];
  residualStd: number;
}

export function computeLinearRegressionForecast(
  series: Array<{ x: number; y: number }>,
  horizonSteps = 1
): RegressionForecast {
  const n = series.length;
  if (n < 2) {
    const val = n === 1 ? Math.round(series[0].y) : 0;
    return {
      slope: 0,
      intercept: val,
      rSquared: 0,
      trend: 'STABLE',
      nextPrediction: val,
      intervalLow80: val,
      intervalHigh80: val,
      horizonPredictions: Array.from({ length: horizonSteps }, () => val),
      residualStd: 0,
    };
  }

  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const pt of series) {
    sumX += pt.x;
    sumY += pt.y;
    sumXY += pt.x * pt.y;
    sumXX += pt.x * pt.x;
  }

  const denom = n * sumXX - sumX * sumX;
  const slope = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
  const meanX = sumX / n;
  const meanY = sumY / n;
  const intercept = meanY - slope * meanX;

  let ssTot = 0, ssRes = 0;
  for (const pt of series) {
    const pred = intercept + slope * pt.x;
    ssTot += Math.pow(pt.y - meanY, 2);
    ssRes += Math.pow(pt.y - pred, 2);
  }
  const rSquared = ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 0;
  const residualStd = n > 2 ? Math.sqrt(ssRes / (n - 2)) : Math.sqrt(ssRes / n);

  const lastX = series[n - 1].x;
  const horizonPredictions: number[] = [];
  for (let h = 1; h <= horizonSteps; h++) {
    horizonPredictions.push(Math.max(0, Math.round(intercept + slope * (lastX + h))));
  }

  const nextPrediction = horizonPredictions[0] ?? Math.round(meanY);
  const z80 = 1.2816;
  const margin = Math.round(z80 * residualStd);

  // Relative slope significance check: >1.5% change over full series length with meaningful R²
  const totalRelativeChange = meanY > 0 ? (slope * n) / meanY : 0;
  let trend: 'RISING' | 'FALLING' | 'STABLE' = 'STABLE';
  if (totalRelativeChange > 0.04 && rSquared >= 0.15) trend = 'RISING';
  else if (totalRelativeChange < -0.04 && rSquared >= 0.15) trend = 'FALLING';

  return {
    slope: Math.round(slope * 100) / 100,
    intercept: Math.round(intercept * 100) / 100,
    rSquared: Math.round(rSquared * 1000) / 1000,
    trend,
    nextPrediction,
    intervalLow80: Math.max(0, nextPrediction - margin),
    intervalHigh80: Math.max(0, nextPrediction + margin),
    horizonPredictions,
    residualStd: Math.round(residualStd),
  };
}

/**
 * Exponentially Weighted Moving Average (EWMA) — puts higher weight on recent uplifts.
 */
export function computeEWMA(values: number[], alpha = 0.35): number {
  const clean = values.filter(v => Number.isFinite(v) && v >= 0);
  if (clean.length === 0) return 0;
  let ewma = clean[0];
  for (let i = 1; i < clean.length; i++) {
    ewma = alpha * clean[i] + (1 - alpha) * ewma;
  }
  return Math.round(ewma);
}

export interface AnomalyItem<T> {
  item: T;
  value: number;
  median: number;
  modifiedZScore: number;
  deviationPct: number;
  severity: 'high' | 'low';
}

/**
 * Robust Modified Z-Score anomaly detector using Median Absolute Deviation (MAD).
 * Formula: M_i = 0.6745 * (x_i - median) / MAD
 */
export function detectAnomaliesMAD<T>(
  items: T[],
  getValue: (item: T) => number,
  threshold = 2.5
): { median: number; mad: number; anomalies: AnomalyItem<T>[] } {
  const pairs = items
    .map(item => ({ item, value: getValue(item) }))
    .filter(p => Number.isFinite(p.value) && p.value > 0);

  if (pairs.length < 4) {
    return { median: pairs.length ? pairs[0].value : 0, mad: 0, anomalies: [] };
  }

  const sortedVals = pairs.map(p => p.value).sort((a, b) => a - b);
  const median = quantile(sortedVals, 0.5);
  const absDevs = sortedVals.map(v => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = quantile(absDevs, 0.5);

  // Fallback to stdDev if MAD === 0 (e.g. >50% identical readings)
  const mean = sortedVals.reduce((a, b) => a + b, 0) / sortedVals.length;
  const stdDev = Math.sqrt(
    sortedVals.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / Math.max(1, sortedVals.length - 1)
  );

  const anomalies: AnomalyItem<T>[] = [];
  for (const p of pairs) {
    let z = 0;
    if (mad > 0) {
      z = (0.6745 * (p.value - median)) / mad;
    } else if (stdDev > 0) {
      z = (p.value - mean) / stdDev;
    }
    if (Math.abs(z) >= threshold) {
      const deviationPct = median > 0 ? Math.round(((p.value - median) / median) * 1000) / 10 : 0;
      anomalies.push({
        item: p.item,
        value: Math.round(p.value),
        median: Math.round(median),
        modifiedZScore: Math.round(z * 100) / 100,
        deviationPct,
        severity: z > 0 ? 'high' : 'low',
      });
    }
  }

  anomalies.sort((a, b) => Math.abs(b.modifiedZScore) - Math.abs(a.modifiedZScore));
  return { median: Math.round(median), mad: Math.round(mad), anomalies };
}

export interface StockRunwayResult {
  totalOnHandLiters: number;
  totalCapacityLiters: number;
  utilizationPct: number;
  deadStockLiters: number;
  usableStockLiters: number;
  dailyBurnLiters: number;
  grossDaysCover: number;
  usableDaysCover: number;
  projectedDepletionDate: string | null;
  status: 'HEALTHY' | 'WATCH' | 'CRITICAL';
  nextShipment?: {
    vessel: string;
    arrivalDate: string;
    orderQtyMt: number;
    estimatedLiters: number;
    daysUntilArrival: number;
    isConfirmed: boolean;
    arrivesBeforeDeadStock: boolean;
  };
}

/**
 * Computes Jet A-1 bulk storage runway, projected depletion date, and upcoming shipment safety margin.
 */
export function computeStockRunway(
  tanks: Tank[],
  dailyBurnLiters: number,
  deadStockLiters?: number,
  upcomingShipments: ShipmentData[] = [],
  referenceDateIso?: string
): StockRunwayResult {
  const jetTanks = tanks.filter(t => t.type === FuelType.JET_A1 || !t.type);
  const pool = jetTanks.length > 0 ? jetTanks : tanks;

  const totalOnHandLiters = Math.round(pool.reduce((s, t) => s + Math.max(0, t.currentLevel || 0), 0));
  const totalCapacityLiters = Math.round(pool.reduce((s, t) => s + Math.max(0, t.capacity || 0), 0));
  const computedDeadStock = deadStockLiters !== undefined
    ? deadStockLiters
    : Math.round(pool.reduce((s, t) => s + Math.max(0, t.safeMinLevel || 0), 0));
  const usableStockLiters = Math.max(0, totalOnHandLiters - computedDeadStock);
  const utilizationPct = totalCapacityLiters > 0 ? Math.round((totalOnHandLiters / totalCapacityLiters) * 1000) / 10 : 0;

  const safeBurn = dailyBurnLiters > 0 ? dailyBurnLiters : 550000;
  const grossDaysCover = Math.round((totalOnHandLiters / safeBurn) * 10) / 10;
  const usableDaysCover = Math.round((usableStockLiters / safeBurn) * 10) / 10;

  const refIso = referenceDateIso && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateIso)
    ? referenceDateIso
    : new Date().toISOString().slice(0, 10);
  const [ry, rm, rd] = refIso.split('-').map(Number);
  const refMs = Date.UTC(ry, rm - 1, rd);

  let projectedDepletionDate: string | null = null;
  if (usableDaysCover > 0 && usableDaysCover < 365) {
    const depDt = new Date(refMs + Math.floor(usableDaysCover) * 86400000);
    projectedDepletionDate = depDt.toISOString().slice(0, 10);
  }

  let nextShipment: StockRunwayResult['nextShipment'];
  const activeShipments = upcomingShipments
    .filter(s => !s.isCancelled && s.arrivalDate && s.arrivalDate >= refIso && s.status !== 'COMPLETED')
    .sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));

  if (activeShipments.length > 0) {
    const s = activeShipments[0];
    const [sy, sm, sd] = s.arrivalDate.slice(0, 10).split('-').map(Number);
    const daysUntilArrival = Math.max(0, Math.round((Date.UTC(sy, sm - 1, sd) - refMs) / 86400000));
    nextShipment = {
      vessel: s.vessel || s.shipmentNumber || 'Upcoming Tanker',
      arrivalDate: s.arrivalDate.slice(0, 10),
      orderQtyMt: s.orderQtyMt || 0,
      estimatedLiters: Math.round((s.orderQtyMt || 0) * 1250), // ~0.80 kg/L -> 1 MT = 1250 L
      daysUntilArrival,
      isConfirmed: !!s.isConfirmed,
      arrivesBeforeDeadStock: daysUntilArrival < usableDaysCover,
    };
  }

  let status: StockRunwayResult['status'] = 'HEALTHY';
  if (usableDaysCover < 4 || (nextShipment && !nextShipment.arrivesBeforeDeadStock && usableDaysCover < 10)) {
    status = 'CRITICAL';
  } else if (usableDaysCover < 8) {
    status = 'WATCH';
  }

  return {
    totalOnHandLiters,
    totalCapacityLiters,
    utilizationPct,
    deadStockLiters: computedDeadStock,
    usableStockLiters,
    dailyBurnLiters: Math.round(safeBurn),
    grossDaysCover,
    usableDaysCover,
    projectedDepletionDate,
    status,
    nextShipment,
  };
}
