export const MACL_DEPARTMENTS = [
  'POWER HOUSE',
  'WATER SUPPLY',
  'HVAC',
  'ELECTRICAL',
  'ELECTRICAL SERVICES',
  'BUILDING MAINTENANCE',
  'MECHANICAL SERVICES',
  'CIVIL WORKS',
  'CARPENTRY',
  'A.F.R.S / FIRE (ARFF)',
  'M.S.U',
  'ROAD & HARBOUR',
  'GROUND SUPPORT (GSE)',
  'AIRSIDE OPERATIONS',
  'TRANSPORT / FLEET',
  'SECURITY',
  'FUEL SERVICES',
  'ESTATE & FACILITIES',
] as const;

export const QUICK_MACL_DEPARTMENTS = [
  'POWER HOUSE',
  'WATER SUPPLY',
  'HVAC',
  'ELECTRICAL',
  'BUILDING MAINTENANCE',
  'MECHANICAL SERVICES',
] as const;

export function normalizeMaclDepartment(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*\(MACL\)\s*/gi, '')
    .replace(/^MACL\s+/i, '')
    .trim()
    .toUpperCase();
}
