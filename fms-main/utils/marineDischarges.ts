import { FuelType } from '../types';

export const MARINE_DISCHARGE_STORAGE_KEY = 'fms_marine_discharge_logs';
export const MARINE_DISCHARGE_UPDATED_EVENT = 'fms-marine-discharges-updated';

export interface NormalizedTankPhase {
  dip: number;
  tableVolKl: number;
  roofCorrKl: number;
  netVolKl: number;
  obsDensity: number;
  obsTemp: number;
  density15: number;
  tankTemp: number;
  vcf: number;
  kl15: number;
}

export interface NormalizedTankReceipt {
  tankId: string;
  before: NormalizedTankPhase;
  after: NormalizedTankPhase;
  obsVolKl: number;
  receipt15Kl: number;
}

export interface NormalizedMarineDischarge {
  id: string;
  date: string; // YYYY-MM-DD
  vesselName: string;
  shipmentNo: string;
  product: FuelType;
  reportType: 'JETA1' | 'MGO' | 'PETROL';
  tanksLabel: string;
  status: string;
  started: string;
  completed: string;
  // Volumes & Quantities (standardized)
  observedLiters: number;
  volume15Liters: number;
  observedKl: number;
  volume15Kl: number;
  quantityMt: number;
  blQuantityMt: number;
  blDensity: number;
  wcf: number;
  usBarrels: number;
  longTons: number;
  diffMt: number;
  pctDiff: number;
  remarks: string;
  preparedBy: string;
  tank1?: NormalizedTankReceipt;
  tank2?: NormalizedTankReceipt;
  raw: any;
}

const toNum = (v: any): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const normalizeDateStr = (val?: string): string => {
  if (!val) return '';
  const s = String(val).trim();
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return s;
};

const normalizePhase = (rawPhase: any, calcPhase: any, scaleDivisor: number): NormalizedTankPhase => ({
  dip: toNum(rawPhase?.grossDip),
  tableVolKl: toNum(rawPhase?.tableVolume) / scaleDivisor,
  roofCorrKl: toNum(rawPhase?.roofCorrection) / scaleDivisor,
  netVolKl: toNum(calcPhase?.tableVolLessRoof ?? calcPhase?.volLessWater ?? rawPhase?.tableVolume) / scaleDivisor,
  obsDensity: toNum(rawPhase?.densityObserved),
  obsTemp: toNum(rawPhase?.temperature),
  density15: toNum(calcPhase?.density15 ?? rawPhase?.density15),
  tankTemp: toNum(rawPhase?.tankTemperature),
  vcf: toNum(calcPhase?.vcf),
  kl15: toNum(calcPhase?.kl15) / scaleDivisor,
});

export const normalizeMarineDischargeRecord = (raw: any): NormalizedMarineDischarge => {
  const summary = raw?.summary || {};
  const header = raw?.header || {};
  const tData = raw?.tanksData || {};

  // Detect if an older entry accidentally stored Litres in tableVolume instead of KL
  // (A single bulk tanker discharge at VIA is always < 60,000 KL / < 50,000 MT)
  const rawVol15 = toNum(summary.totalVolume15 ?? summary.totalObservedVolume ?? 0);
  const rawObsVol = toNum(summary.totalObservedVolume ?? rawVol15);
  const rawMt = toNum(summary.metricTonsAir ?? raw?.quantity ?? 0);

  const isLegacyLitersStoredAsKl = rawVol15 > 200_000 || rawObsVol > 200_000;
  const scaleDivisor = isLegacyLitersStoredAsKl ? 1000 : 1;

  const volume15Kl = rawVol15 / scaleDivisor;
  const observedKl = rawObsVol / scaleDivisor;
  const volume15Liters = Math.round(volume15Kl * 1000);
  const observedLiters = Math.round(observedKl * 1000);

  const quantityMt = rawMt > 200_000 ? rawMt / 1000 : rawMt;
  const blQuantityMt = toNum(header.blQtyAir ?? header.blQty ?? quantityMt);
  const blDensity = toNum(header.blDensity ?? 0);
  const wcf = toNum(summary.wcf ?? (blDensity > 0 ? Math.max(0, blDensity - 0.0011) : 0));
  const rawBarrels = toNum(summary.usBarrels ?? 0);
  const usBarrels = isLegacyLitersStoredAsKl && rawBarrels > 1_000_000 ? rawBarrels / 1000 : rawBarrels;
  const rawLongTons = toNum(summary.longTons ?? 0);
  const longTons = rawLongTons > 200_000 ? rawLongTons / 1000 : rawLongTons;
  const diffMt = blQuantityMt > 0 ? quantityMt - blQuantityMt : toNum(summary.diffQty ?? 0);
  const pctDiff = blQuantityMt > 0 ? Number(((diffMt / blQuantityMt) * 100).toFixed(2)) : toNum(summary.diffPercentage ?? 0);

  const t1Id = tData?.t1?.after?.tankId || tData?.t1?.before?.tankId || '';
  const t2Id = tData?.t2?.after?.tankId || tData?.t2?.before?.tankId || '';
  const tankIds = [t1Id, t2Id].filter(Boolean);
  const tanksLabel = tankIds.length > 0 ? tankIds.join(' / ') : (raw?.tankName || 'Depot Tank');

  const productRaw = String(raw?.product || '').toUpperCase();
  const reportType: 'JETA1' | 'MGO' | 'PETROL' =
    raw?.reportType === 'MGO' || productRaw.includes('DIESEL') || productRaw.includes('MGO')
      ? 'MGO'
      : raw?.reportType === 'PETROL' || productRaw.includes('PETROL') || productRaw.includes('MOGAS')
      ? 'PETROL'
      : 'JETA1';

  const product: FuelType =
    reportType === 'MGO'
      ? FuelType.DIESEL
      : reportType === 'PETROL'
      ? FuelType.PETROL
      : FuelType.JET_A1;

  const date = normalizeDateStr(raw?.date || header.completedDate || header.startedDate);
  const started = [header.startedDate, header.startedTime].filter(Boolean).join(' ') || date;
  const completed = [header.completedDate, header.completedTime].filter(Boolean).join(' ') || date;

  const tank1: NormalizedTankReceipt | undefined = tData?.t1
    ? {
        tankId: t1Id || raw?.tankName || 'Tank 1',
        before: normalizePhase(tData.t1.before, tData.t1.beforeCalc, scaleDivisor),
        after: normalizePhase(tData.t1.after, tData.t1.afterCalc, scaleDivisor),
        obsVolKl: toNum(tData.t1.obsVol) / scaleDivisor,
        receipt15Kl: toNum(tData.t1.receipt15) / scaleDivisor,
      }
    : undefined;

  const tank2: NormalizedTankReceipt | undefined = tData?.t2
    ? {
        tankId: t2Id || 'Tank 2',
        before: normalizePhase(tData.t2.before, tData.t2.beforeCalc, scaleDivisor),
        after: normalizePhase(tData.t2.after, tData.t2.afterCalc, scaleDivisor),
        obsVolKl: toNum(tData.t2.obsVol) / scaleDivisor,
        receipt15Kl: toNum(tData.t2.receipt15) / scaleDivisor,
      }
    : undefined;

  return {
    id: String(raw?.id || `disc-${date}-${raw?.bol || Math.random()}`),
    date,
    vesselName: String(raw?.vessel || header.tankerName || header.vessel || 'Unknown Tanker').toUpperCase(),
    shipmentNo: String(raw?.bol || header.shipmentNo || header.reportNo || raw?.id || 'N/A').toUpperCase(),
    product,
    reportType,
    tanksLabel,
    status: String(raw?.status || 'COMPLETED').toUpperCase(),
    started,
    completed,
    observedLiters,
    volume15Liters,
    observedKl,
    volume15Kl,
    quantityMt,
    blQuantityMt,
    blDensity,
    wcf,
    usBarrels,
    longTons,
    diffMt,
    pctDiff,
    remarks: String(header.remarks || raw?.remarks || ''),
    preparedBy: String(header.preparedBy || raw?.preparedBy || 'Depot Operations'),
    tank1,
    tank2,
    raw,
  };
};

export const getMarineDischargeRecords = (): NormalizedMarineDischarge[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(MARINE_DISCHARGE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeMarineDischargeRecord);
  } catch {
    return [];
  }
};

export const notifyMarineDischargesUpdated = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(MARINE_DISCHARGE_UPDATED_EVENT));
  }
};
