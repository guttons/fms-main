import { UserRole } from '../types';

/**
 * Official MACL Into-Plane (ITP) Staff Designations sourced from
 * `ITP Operations Log Entry - login.csv` (lines 54-130).
 *
 * IMPORTANT: Strictly keyed by normalized RC Number (employeeId) — NEVER by name —
 * to prevent collisions on duplicate staff names across ITP and Depot
 * (e.g., Ahmed Ibrahim A-8369 vs 12449; Ali Ibrahim A-3047 vs 14657).
 *
 * This registry ONLY provides job designations and NEVER modifies RBAC roles.
 */
export const ITP_DESIGNATION_BY_RC: Record<string, string> = {
  'A-3046': 'Manager, Into-Plane Operations',
  'A-3968': 'Senior Executive, Into-Plane',
  'A-3162': 'Senior Executive, Into-Plane',
  'A-2708': 'Senior Executive, Into-Plane',
  'A-3047': 'Senior Executive, Into-Plane',
  'A-5384': 'Senior Executive, Fuelling',
  'A-1361': 'Senior Supervisor, Refueller',
  '1972': 'Senior Supervisor, Refueller',
  'A-1159': 'Senior Supervisor, Refueller',
  'A-6102': 'Executive, Fuelling',
  'A-3292': 'Executive, ITP Dispatch',
  'A-3639': 'Senior Officer, Fueling',
  'A-6600': 'Senior Officer, Fueling',
  'A-3054': 'Senior Technician, Refueller',
  'A-2662': 'Senior Technician, Refueller',
  'A-2709': 'Senior Technician, Refueller',
  'A-4707': 'Senior Technician, Refueller',
  'A-6155': 'Officer, Fuelling',
  'A-6606': 'Assistant Officer, Fueling',
  'A-7881': 'Assistant Officer, Fueling',
  'A-7000': 'Assistant Officer, Fueling',
  'A-5989': 'Assistant Officer, Fueling',
  'A-9117': 'Assistant Officer, Fueling',
  'A-8724': 'Assistant Officer, Fueling',
  'A-8027': 'Assistant Officer, Fueling',
  'A-7271': 'Assistant Officer, Fueling',
  'A-8276': 'Assistant Officer, Fueling',
  'A-6422': 'Assistant Officer, Fueling',
  'A-6252': 'Assistant Officer, Fueling',
  'A-9012': 'Assistant Officer, Fueling',
  'A-8026': 'Assistant Officer, Fueling',
  'A-5811': 'Assistant Officer, Fueling',
  'A-4716': 'Assistant Officer, Fueling',
  'A-7708': 'Assistant Officer, Fueling',
  'A-8810': 'Assistant Officer, Fueling',
  'A-8288': 'Assistant Officer, Fueling',
  'A-3287': 'Assistant Officer, Fueling',
  'A-7265': 'Assistant Officer, Fueling',
  'A-7302': 'Assistant Officer, Fueling',
  'A-9168': 'Assistant Officer, Fueling',
  'A-5438': 'Assistant Officer, Fueling',
  'A-7449': 'Assistant Officer, Fueling',
  'A-10608': 'Assistant Officer, Fueling',
  'A-10609': 'Assistant Officer, Fueling',
  'A-10785': 'Assistant Officer, Fueling',
  'A-6746': 'Assistant Officer, Fueling',
  'A-7323': 'Operator, Refueller',
  'A-6980': 'Operator, Refueller',
  'A-5582': 'Operator, Refueller',
  'A-6836': 'Operator, Refueller',
  'A-5055': 'Operator, Refueller',
  'A-8369': 'Operator, Refueller',
  'A-3036': 'Operator, Refueller',
  'A-7523': 'Officer, Fuelling',
  'A-9116': 'Operator, Refueller',
  'A-7282': 'Operator, Refueller',
  'A-8581': 'Operator, Refueller',
  'A-6780': 'Operator, Refueller',
  '472': 'Operator, Refueller',
  'A-5701': 'Operator, Refueller',
  'A-8387': 'Operator, Refueller',
  'A-8633': 'Operator, Refueller',
  'A-7483': 'Operator, Refueller',
  'A-6133': 'Operator, Refueller',
  'A-5728': 'Operator, Refueller',
  'A-3052': 'Operator, Refueller',
  'A-4718': 'Operator, Refueller',
  'A-3038': 'Operator, Refueller',
  'A-9043': 'Operator, Refueller',
  'A-3166': 'Operator, Refueller',
  'A-10607': 'Operator, Refueller',
  'A-10740': 'Operator, Refueller',
  'A-10739': 'Operator, Refueller',
  'A-10721': 'Operator, Refueller',
  'A-10985': 'Assistant Officer, Fueling',
  'A-10984': 'Assistant Officer, Fueling',
  'A-11072': 'Operator, Refueller',
};

export const OFFICIAL_ITP_DESIGNATION_OPTIONS: string[] = Array.from(
  new Set(Object.values(ITP_DESIGNATION_BY_RC))
);

/**
 * Generic role-derived fallback designations that should be automatically
 * upgraded to the official ITP CSV designation when an RC match exists.
 */
const GENERIC_FALLBACK_DESIGNATIONS = new Set([
  'system administrator',
  'itp manager',
  'depot manager',
  'itp officer',
  'itp operator',
  'hd operator',
  'depot operator',
  'itp supervisor',
  'executive',
  'commercial officer',
  'finance manager',
  'fuel management officer',
  'aviation customer',
  'macl management',
  'fuel administration',
]);

// Build compact lookup table supporting both "A-3046" and "A3046" forms
const NORMALIZED_RC_LOOKUP: Record<string, string> = {};
Object.entries(ITP_DESIGNATION_BY_RC).forEach(([rc, designation]) => {
  const upper = rc.trim().toUpperCase();
  NORMALIZED_RC_LOOKUP[upper] = designation;
  NORMALIZED_RC_LOOKUP[upper.replace(/-/g, '')] = designation;
});

export function normalizeRcNumber(rc?: string | null): string {
  return (rc || '').trim().toUpperCase();
}

/**
 * Lookup official ITP designation strictly by RC Number (employeeId).
 */
export function getItpDesignationByRc(employeeId?: string | null): string | undefined {
  const clean = normalizeRcNumber(employeeId);
  if (!clean) return undefined;
  return NORMALIZED_RC_LOOKUP[clean] || NORMALIZED_RC_LOOKUP[clean.replace(/-/g, '')];
}

/**
 * Resolves the effective designation for a staff record:
 * 1. If the record already has a custom, non-generic designation (e.g., set by Admin), keep it.
 * 2. Otherwise, if the RC number matches the official ITP CSV table, return that official designation.
 * 3. Otherwise, return the existing designation (if any).
 */
export function resolveStaffDesignation(staff: {
  employeeId?: string | null;
  designation?: string | null;
  role?: UserRole;
}): string | undefined {
  const existing = (staff.designation || '').trim();
  const isGeneric = !existing || GENERIC_FALLBACK_DESIGNATIONS.has(existing.toLowerCase());
  const itpOfficial = getItpDesignationByRc(staff.employeeId);

  if (!isGeneric) {
    return existing;
  }
  if (itpOfficial) {
    return itpOfficial;
  }
  return existing || undefined;
}
