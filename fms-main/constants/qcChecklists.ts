import type {
  DailyVehicleQcSummary,
  QcEquipmentCategory,
  QcEquipmentCheck,
  QcEquipmentCheckItem,
  QcSamplingLog,
} from '../types';

export interface QcTemplateItemDef {
  key: string;
  section: 'A' | 'B';
  labelEn: string;
  labelDv: string;
  actionEn: string;
  actionDv: string;
  critical?: boolean;
  specialWidget?: 'warning_lights' | 'random_interlock' | 'bonding_reels';
}

export interface VehicleQcProfile {
  equipmentId: string;
  category: QcEquipmentCategory;
  formNumber: 'OM-001';
  hasAdBlue: boolean;
  hasFuellingPlatform: boolean;
  hasDpLimitingReset: boolean;
  hasDefuelingAndBottomOverrideSeals: boolean;
  warningLights: string[];
  bondingReels: string[];
  automotiveItems: QcTemplateItemDef[];
  refuelingItems: QcTemplateItemDef[];
}

// ─── Shared Warning Light Presets (exact per MACL fleet wiring) ───────────────
export const WARNING_LIGHTS_STANDARD = ['PTO - White', 'Interlock - Amber', 'Override - Red'];
export const WARNING_LIGHTS_FLASH = ['PTO - Amber', 'Interlock - Red/Slow Flash', 'Override - Red/Fast Flash'];

// ─── Random Interlock Presets (JIG 1 Compliance) ──────────────────────────────
export const RF_INTERLOCK_PRESETS = [
  'Bottom Loading Adapter',
  'Nozzle Stowage (Left)',
  'Nozzle Stowage (Right)',
  'Deck Hose Nozzle Stowage',
  'Hose Reel Stowage / Interlock',
  'Fuelling Platform Raise / Stow',
  'Bonding Reel Stowage (Left)',
  'Bonding Reel Stowage (Right)',
  'Overfill Protection / High-Level Sensor',
  'Top Access Ladder / Handrail',
  'Side Cabinet / Control Panel Door',
  'Deadman Handle Stowage',
  'Meter / Pump Compartment Door',
  'PTO Engagement Interlock',
];

export const HD_INTERLOCK_PRESETS = [
  'Intake Coupler Stowage',
  'Intake Hose Lift Arm',
  'Nozzle Stowage (Deck Left)',
  'Nozzle Stowage (Deck Right)',
  'Nozzle Stowage (Hose Reel)',
  'Fuelling Platform Raise / Lower',
  'Bonding Reel Stowage (Front Left)',
  'Bonding Reel Stowage (Front Right)',
  'Bonding Reel Stowage (Rear Right)',
  'Wing Touch / Wand Sensor',
  'Lanyard / Breakaway Interlock',
  'Control Panel / Cabinet Door',
  'Hydrant Pit Coupler Interlock',
  'Emergency Shut-Off Interlock',
];

// ─── Bilingual Operational Notes (exact from attached OM-001 sheets) ──────────
export const RF_DAILY_NOTES = [
  {
    en: '1. Any fluids, when checked & found below the level immediate action must be taken.',
    dv: '1. ޗެކްކުރުމަށްފަހު ހުންނަންވާ ލެވެލްއަށްވުރެ މަދުކަމަށް ފެންނަނަމަ ވަގުތުން އެކަން ހައްލުކުރުން.',
  },
  {
    en: '2. Any broken seal found should be replaced.',
    dv: '2. އެއްވެސް ސީލްއެއް ކެޑިފައިވާނަމަ ވަގުތުން ބަދަލުކުރުން.',
  },
  {
    en: '3. Daily random interlock check involves removing a random interlock from its designated stowage and checking if interlock indicator light turns on.',
    dv: '3. ޑެއިލީ އިންޓަރލޮކް ޗެކްކުރާނީ އިންޓަރލޮކްއެއް ނެގުމަށްފަހު އިންޑިކޭޓަރ ލައިޓް މަސައްކަތްކުރޭތޯ ބަލައިގެން.',
  },
  {
    en: '4. Any defects should be reported to Shift-Incharge.',
    dv: '4. އެއްވެސް މައްސަލައެއް ދިމާވެއްޖެނަމަ ޝިފްޓް އިންޗާރޖްއަށް ރިޕޯރޓްކުރުން.',
  },
];

export const HD_DAILY_NOTES = [
  {
    en: '1. When checked & found below the level immediate action must be taken.',
    dv: '1. ޗެކްކުރުމަށްފަހު ހުންނަންވާ ލެވެލްއަށްވުރެ މަދުކަމަށް ފެންނަނަމަ ވަގުތުން އެކަން ހައްލުކުރުން.',
  },
  {
    en: '2. Any broken seal found should be replaced.',
    dv: '2. އެއްވެސް ސީލްއެއް ކެޑިފައިވާނަމަ ވަގުތުން ބަދަލުކުރުން.',
  },
  {
    en: '3. Any defects should be reported to Shift-Incharge.',
    dv: '3. އެއްވެސް މައްސަލައެއް ދިމާވެއްޖެނަމަ ޝިފްޓް އިންޗާރޖްއަށް ރިޕޯރޓްކުރުން.',
  },
];

// ─── Refueller (RF) Base Catalog (English + Exact Faruma Dhivehi) ─────────────
const RF_AUTO_CATALOG: Record<string, QcTemplateItemDef> = {
  bodywork: {
    key: 'rf_auto_bodywork',
    section: 'A',
    labelEn: 'External bodywork checks (for dents/scratches/damages)',
    labelDv: 'ވެހިކަލް ބޭރުފުށުން ގެއްލުންވެފަ ހުރިތޯ ބެލުން',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
  },
  engine_oil: {
    key: 'rf_auto_engine_oil',
    section: 'A',
    labelEn: 'Engine Oil Level',
    labelDv: 'އިންޖީނުގެ އަޑީތެޔޮ ހުރި މިންވަރު',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
  },
  adblue: {
    key: 'rf_auto_adblue',
    section: 'A',
    labelEn: 'Adblue Level',
    labelDv: 'އެޑް ބްލޫ ހުރި މިންވަރު',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
  },
  radiator: {
    key: 'rf_auto_radiator',
    section: 'A',
    labelEn: 'Water level in radiator',
    labelDv: 'ރޭޑިއޭޓަރ ގައި ފެން ހުރި މިންވަރު',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
  },
  diesel: {
    key: 'rf_auto_diesel',
    section: 'A',
    labelEn: 'Diesel level',
    labelDv: 'ޑީސަލް ހުރި މިންވަރު',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
  },
  tyres: {
    key: 'rf_auto_tyres',
    section: 'A',
    labelEn: 'Tyre Inflation & condition',
    labelDv: 'ޓަޔަރގެ ވައި ހުރިތޯ އަދި މައްސަލައެއް އުޅޭތޯ',
    actionEn: 'Visual Check',
    actionDv: 'ބެލުމަށް',
    critical: true,
  },
  oil_air_pressure: {
    key: 'rf_auto_oil_air_pressure',
    section: 'A',
    labelEn: 'Engine Oil pressure and Air Pressure',
    labelDv: 'އިންޖީން އޮއިލް ޕްރެޝަރ އަދި ވައިގެ ޕްރެޝަރ',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  lights_wipers: {
    key: 'rf_auto_lights_wipers',
    section: 'A',
    labelEn: 'Lights, Indicators and Wipers',
    labelDv: 'ލައިޓް، ސިގްނަލް އަދި ވައިޕަރ',
    actionEn: 'Test',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ޓެސްޓްކުރުމަށް',
  },
  horn_mirrors: {
    key: 'rf_auto_horn_mirrors',
    section: 'A',
    labelEn: 'Horn, Mirrors and Reflectors',
    labelDv: 'ބަރުގޮނު، ލޯގަނޑުތައް އަދި ރިފްލެކްޓަރ',
    actionEn: 'Check condition',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ބެލުން',
  },
  alternator: {
    key: 'rf_auto_alternator',
    section: 'A',
    labelEn: 'Alternator Charge',
    labelDv: 'ބެޓްރި ޗާރޖް',
    actionEn: 'Check condition',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ބެލުން',
  },
  wheel_nuts: {
    key: 'rf_auto_wheel_nuts',
    section: 'A',
    labelEn: 'Wheel nut tightness',
    labelDv: 'ފުރޮޅުގެ ނަޓްތައް ރަގަޅަށް ބާރުވެފައިތޯ ބެލުން',
    actionEn: 'Check condition',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ބެލުން',
    critical: true,
  },
  steering: {
    key: 'rf_auto_steering',
    section: 'A',
    labelEn: 'Steering',
    labelDv: 'ހުންގާނު ފަސޭހަކަމާއި އެކު މަސައްކަތް ކުރޭތޯ ބެލުން',
    actionEn: 'Check condition',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ބެލުން',
    critical: true,
  },
  gears: {
    key: 'rf_auto_gears',
    section: 'A',
    labelEn: 'Gear positions',
    labelDv: 'ގިޔަރ ރަގަޅަށް މަސައްކަތް ކުރޭތޯ ބެލުން',
    actionEn: 'Check condition',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ބެލުން',
  },
  brakes: {
    key: 'rf_auto_brakes',
    section: 'A',
    labelEn: 'Brakes and hand brakes',
    labelDv: 'ބްރޭކްސް އަދި ހޭންޑް ބްރޭކްސް',
    actionEn: 'Test',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ޓެސްޓްކުރުމަށް',
    critical: true,
  },
  platform: {
    key: 'rf_auto_platform',
    section: 'A',
    labelEn: 'Fuelling Platform Operation',
    labelDv: 'ފިއުލިންގް ޕްލެޓްފޯރމް',
    actionEn: 'Test',
    actionDv: 'މަސައްކަތް ކުރޭތޯ ޓެސްޓްކުރުމަށް',
  },
  exhaust: {
    key: 'rf_auto_exhaust',
    section: 'A',
    labelEn: 'Exhaust pipe & spark Arresting Mufflers',
    labelDv: 'ދުންހޮޅި އަދި ބެރު',
    actionEn: 'Leaks, Cracks & noise',
    actionDv: 'ލީކް، ރެނދު އަދި އަޑު',
    critical: true,
  },
};

const RF_REFUEL_CATALOG: Record<string, QcTemplateItemDef> = {
  interlock_seals: {
    key: 'rf_ref_interlock_seals',
    section: 'B',
    labelEn: 'Interlock & Deadman Override seals',
    labelDv: 'އިންޓަރ ލޮކް އަދި ޑެޑްމޭން އޯވަރރައިޑް ސީލްސް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  air_reg_seals: {
    key: 'rf_ref_air_reg_seals',
    section: 'B',
    labelEn: 'Air pressure regulator seals',
    labelDv: 'އެއަރ ޕްރެޝަރ ރެގިއުލޭޓަރ ގެ ސީލްސް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  warning_lights: {
    key: 'rf_ref_warning_lights',
    section: 'B',
    labelEn: 'PTO, Interlock & Override warning lights',
    labelDv: 'ޕީ.ޓީ.އޯ، އިންޓަރލޮކް އަދި އޯވަރައިޑް ބޮކިތައް ހުރީ ރަނގަޅަށްތޯ ބެލުން',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
    specialWidget: 'warning_lights',
  },
  random_interlock: {
    key: 'rf_ref_random_interlock',
    section: 'B',
    labelEn: 'Random Interlock Check (specify in remarks)',
    labelDv: 'އިންޓަރލޮކް އެއް ރަނގަޅަށް މަސައްކަތްކުރޭތޯ ބެލުން',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
    specialWidget: 'random_interlock',
  },
  hose_swivel_seals: {
    key: 'rf_ref_hose_swivel_seals',
    section: 'B',
    labelEn: 'Hose and Swivel seals',
    labelDv: 'ހޯސް އެންޑް ސްވެލް ސީލް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  defueling_seals: {
    key: 'rf_ref_defueling_seals',
    section: 'B',
    labelEn: 'Defueling valve seals',
    labelDv: 'ޑިފިއުލިންގް ވޭލްވް ސީލްސް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
  },
  bottom_override_seal: {
    key: 'rf_ref_bottom_override_seal',
    section: 'B',
    labelEn: 'Bottom loading override seal',
    labelDv: 'ބޮޓަމް ލޯޑިންގ އޯވަރރައިޑްގެ ސީލް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  pressure_gauges: {
    key: 'rf_ref_pressure_gauges',
    section: 'B',
    labelEn: 'Pressure gauges',
    labelDv: 'ޕްރެޝަރ ގޭޖްތައް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
  },
  meters: {
    key: 'rf_ref_meters',
    section: 'B',
    labelEn: 'Meters',
    labelDv: 'މީޓަރުތައް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
  },
  dp_limiting: {
    key: 'rf_ref_dp_limiting',
    section: 'B',
    labelEn: 'DP Limiting Reset Secured',
    labelDv: 'ޑީ.ޕީ ލިމިޓިންގ ސްވިޗްގެ ރީސެޓް',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  leaks: {
    key: 'rf_ref_leaks',
    section: 'B',
    labelEn: 'Leaks (tank, pipework, valves & fitting)',
    labelDv: 'ފިއުލިންގް ސިސްޓަމްގައިވާ ލީކްތައް',
    actionEn: 'Report',
    actionDv: 'ރިޕޯރޓް ކުރުމަށް',
    critical: true,
  },
  bonding: {
    key: 'rf_ref_bonding',
    section: 'B',
    labelEn: 'Bonding cables, clips & strip',
    labelDv: 'ބޮންޑިންގް ކޭބަލްސް، ކްލިޕްސް އަދި ސްޓްރިޕްސް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
    specialWidget: 'bonding_reels',
  },
  hose_reel: {
    key: 'rf_ref_hose_reel',
    section: 'B',
    labelEn: 'Hose reel rewind',
    labelDv: 'ހޮޅި އޮޅާއިރު މައްސަލައެއް އުޅޭތޯ',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
  },
  dump_tank: {
    key: 'rf_ref_dump_tank',
    section: 'B',
    labelEn: 'Dump tank',
    labelDv: 'ޑަމްޕް ޓޭންކް',
    actionEn: 'Empty Out',
    actionDv: 'ހުސްކުރުން',
  },
  fuelling_hose: {
    key: 'rf_ref_fuelling_hose',
    section: 'B',
    labelEn: 'Fuelling hose-cuts, cracks, abrasion & slip mark',
    labelDv: 'ތެޔޮއަޅާ ހޮޅި ކެޑުން، ގޭނިފައިވޭތޯބެލުން އަދި ސްލިޕް މާރކް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  sampling_kit: {
    key: 'rf_ref_sampling_kit',
    section: 'B',
    labelEn: 'Sampling kit in place',
    labelDv: 'ސާމްޕަލް ނެގުމަށް ބޭނުންކުރާ ތަކެތި',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
  },
  deadman: {
    key: 'rf_ref_deadman',
    section: 'B',
    labelEn: 'Deadman Function check',
    labelDv: 'ޑެޑްމޭން މަސައްކަތް ކުރޭތޯ ބެލުން',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  bottom_adapter: {
    key: 'rf_ref_bottom_adapter',
    section: 'B',
    labelEn: 'Bottom loading adapter',
    labelDv: 'ބޮޓަމް ލޯޑިންގ އެޑޮޕްޓަރ',
    actionEn: 'Leaks',
    actionDv: 'ލީކްވޭތޯ ބެލުން',
  },
  nozzle_stowage: {
    key: 'rf_ref_nozzle_stowage',
    section: 'B',
    labelEn: 'Nozzle stowage & Dustcaps',
    labelDv: 'ނޮޒްލް ހޯލްޑަރ އަދި ޑަސްޓްކެޕްސް',
    actionEn: 'Leaks',
    actionDv: 'ލީކްވޭތޯ ބެލުން',
  },
  pump: {
    key: 'rf_ref_pump',
    section: 'B',
    labelEn: 'Pump',
    labelDv: 'ޕަންޕް',
    actionEn: 'Leaks',
    actionDv: 'ލީކްވޭތޯ ބެލުން',
    critical: true,
  },
  eyewash_spill: {
    key: 'rf_ref_eyewash_spill',
    section: 'B',
    labelEn: 'Emergency eye wash bottles & Spill kits',
    labelDv: 'އިމަޖެންސީ އައި ވޮޝް ފުޅިތައް އަދި ސްޕިލް ކިޓް',
    actionEn: 'Check',
    actionDv: 'ޗެކްކުރުން',
  },
  fire_extinguisher: {
    key: 'rf_ref_fire_extinguisher',
    section: 'B',
    labelEn: 'Fire Extinguishers seal & Gauges',
    labelDv: 'އަލިފާން ނިއްވާފުޅި ތަކުގެ ސީލް އަދި ގޭޖްތައް',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
    critical: true,
  },
  cleanliness: {
    key: 'rf_ref_cleanliness',
    section: 'B',
    labelEn: 'Cleanliness',
    labelDv: 'ސާފްތާހިރުކަން',
    actionEn: 'Check condition',
    actionDv: 'ޗެކްކުރުން',
  },
};

// ─── Hydrant Dispenser (HD) Base Catalog (exact from HD-01..HD-09 sheets) ────
const HD_AUTO_ITEMS: QcTemplateItemDef[] = [
  { key: 'hd_auto_radiator', section: 'A', labelEn: 'Water level in radiator', labelDv: 'ރޭޑިއޭޓަރ ގައި ފެން ހުރި މިންވަރު', actionEn: 'Check', actionDv: 'ޗެކްކުރުން' },
  { key: 'hd_auto_fluids', section: 'A', labelEn: 'Diesel & Engine Oil, & Adblue level', labelDv: 'ޑީސަލް، އިންޖީނު އޮއިލް އަދި އެޑްބްލޫ ލެވެލް', actionEn: 'Check', actionDv: 'ޗެކްކުރުން' },
  { key: 'hd_auto_tyres', section: 'A', labelEn: 'Tyre Inflation and condition', labelDv: 'ޓަޔަރގެ ވައި ހުރިތޯ އަދި ހާލަތު', actionEn: 'Visual Check', actionDv: 'ބެލުމަށް', critical: true },
  { key: 'hd_auto_pressures', section: 'A', labelEn: 'Engine Oil Pressure and Air Pressure (Pneumatics)', labelDv: 'އިންޖީން އޮއިލް ޕްރެޝަރ އަދި ވައިގެ ޕްރެޝަރ', actionEn: 'Check', actionDv: 'ޗެކްކުރުން', critical: true },
  { key: 'hd_auto_lights', section: 'A', labelEn: 'Lights, Indicators and Wipers', labelDv: 'ލައިޓް، ސިގްނަލް އަދި ވައިޕަރ', actionEn: 'Test', actionDv: 'ޓެސްޓްކުރުން' },
  { key: 'hd_auto_horn', section: 'A', labelEn: 'Horn, Mirrors and Reflectors', labelDv: 'ބަރުގޮނު، ލޯގަނޑުތައް އަދި ރިފްލެކްޓަރ', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
  { key: 'hd_auto_alternator', section: 'A', labelEn: 'Alternator Charge', labelDv: 'ބެޓްރި ޗާރޖް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
  { key: 'hd_auto_wheel_nuts', section: 'A', labelEn: 'Wheel nut tightness', labelDv: 'ފުރޮޅުގެ ނަޓްތައް ބާރުވެފައިތޯ ބެލުން', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
  { key: 'hd_auto_suspension', section: 'A', labelEn: 'Suspension Spring, U bolt', labelDv: 'ސަސްޕެންޝަން ސްޕްރިންގް އަދި ޔޫ-ބޯލްޓް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
  { key: 'hd_auto_steering', section: 'A', labelEn: 'Steering', labelDv: 'ހުންގާނު', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
  { key: 'hd_auto_gears', section: 'A', labelEn: 'Gear positions', labelDv: 'ގިޔަރ ޕޮޒިޝަންތައް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
  { key: 'hd_auto_brakes', section: 'A', labelEn: 'Brakes and hand brakes', labelDv: 'ބްރޭކްސް އަދި ހޭންޑް ބްރޭކްސް', actionEn: 'Test', actionDv: 'ޓެސްޓްކުރުން', critical: true },
  { key: 'hd_auto_hydraulic_pump', section: 'A', labelEn: 'Hydraulic Pump', labelDv: 'ހައިޑްރޯލިކް ޕަންޕް', actionEn: 'Check', actionDv: 'ޗެކްކުރުން' },
  { key: 'hd_auto_platform', section: 'A', labelEn: 'Fuelling Platform Operation', labelDv: 'ފިއުލިންގް ޕްލެޓްފޯރމް', actionEn: 'Test', actionDv: 'ޓެސްޓްކުރުން', critical: true },
  { key: 'hd_auto_wing_touch', section: 'A', labelEn: 'Wing touch devices (Wand sensors)', labelDv: 'ވިންގް ޓަޗް ޑިވައިސް (ވޮންޑް ސެންސަރ)', actionEn: 'Test', actionDv: 'ޓެސްޓްކުރުން', critical: true },
  { key: 'hd_auto_intake_lift', section: 'A', labelEn: 'Intake hose lift operation', labelDv: 'އިންޓޭކް ހޯސް ލިފްޓް', actionEn: 'Test', actionDv: 'ޓެސްޓްކުރުން' },
  { key: 'hd_auto_exhaust', section: 'A', labelEn: 'Exhaust pipe & spark Arresting Mufflers', labelDv: 'ދުންހޮޅި އަދި ސްޕާރކް އެރެސްޓަރ', actionEn: 'Leaks, Cracks & Noise', actionDv: 'ލީކް، ރެނދު އަދި އަޑު', critical: true },
  { key: 'hd_auto_estop', section: 'A', labelEn: 'Emergency Engine Stop', labelDv: 'އިމަޖެންސީ އިންޖީން ސްޓޮޕް', actionEn: 'Test', actionDv: 'ޓެސްޓްކުރުން', critical: true },
];

const buildHdRefuelItems = (includeDpLimiting: boolean): QcTemplateItemDef[] => {
  const list: QcTemplateItemDef[] = [
    { key: 'hd_ref_interlock_seals', section: 'B', labelEn: 'Interlock Override & Deadman Override seals', labelDv: 'އިންޓަރލޮކް އަދި ޑެޑްމޭން އޯވަރރައިޑް ސީލްސް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
    { key: 'hd_ref_air_reg_seals', section: 'B', labelEn: 'Air pressure regulator seals', labelDv: 'އެއަރ ޕްރެޝަރ ރެގިއުލޭޓަރ ސީލްސް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
    { key: 'hd_ref_warning_lights', section: 'B', labelEn: 'PTO, Interlock & Override warning lights', labelDv: 'ޕީ.ޓީ.އޯ، އިންޓަރލޮކް އަދި އޯވަރައިޑް ބޮކިތައް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true, specialWidget: 'warning_lights' },
    { key: 'hd_ref_random_interlock', section: 'B', labelEn: 'Random Interlock Check (specify in remarks)', labelDv: 'ރެންޑަމް އިންޓަރލޮކް ޗެކް', actionEn: 'Check', actionDv: 'ޗެކްކުރުން', critical: true, specialWidget: 'random_interlock' },
    { key: 'hd_ref_deadman', section: 'B', labelEn: 'Deadman Function Check', labelDv: 'ޑެޑްމޭން ފަންކްޝަން ޗެކް', actionEn: 'Test', actionDv: 'ޓެސްޓްކުރުން', critical: true },
    { key: 'hd_ref_hose_swivel', section: 'B', labelEn: 'Hose and Swivel seals', labelDv: 'ހޯސް އެންޑް ސްވެލް ސީލް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
    { key: 'hd_ref_intake_coupler', section: 'B', labelEn: 'Intake coupler', labelDv: 'އިންޓޭކް ކަޕްލަރ', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
    { key: 'hd_ref_nozzle_stowage_cond', section: 'B', labelEn: 'Nozzle stowage & Dustcaps', labelDv: 'ނޮޒްލް ހޯލްޑަރ އަދި ޑަސްޓްކެޕްސް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
    { key: 'hd_ref_pressure_gauges', section: 'B', labelEn: 'Pressure gauges', labelDv: 'ޕްރެޝަރ ގޭޖްތައް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
    { key: 'hd_ref_dp_gauge', section: 'B', labelEn: 'DP Gauge', labelDv: 'ޑީ.ޕީ ގޭޖް', actionEn: 'Visual Check', actionDv: 'ބެލުމަށް', critical: true },
    { key: 'hd_ref_meters', section: 'B', labelEn: 'Meters', labelDv: 'މީޓަރުތައް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
  ];

  if (includeDpLimiting) {
    list.push({
      key: 'hd_ref_dp_limiting',
      section: 'B',
      labelEn: 'DP Limiting Reset Secured',
      labelDv: 'ޑީ.ޕީ ލިމިޓިންގ ރީސެޓް',
      actionEn: 'Check',
      actionDv: 'ޗެކްކުރުން',
      critical: true,
    });
  }

  list.push(
    { key: 'hd_ref_leaks', section: 'B', labelEn: 'Leaks (vehicle pipework, valves & fittings)', labelDv: 'ލީކްތައް (ޕައިޕްވޯކް، ވޭލްވްސް)', actionEn: 'Report', actionDv: 'ރިޕޯރޓްކުރުން', critical: true },
    { key: 'hd_ref_bonding', section: 'B', labelEn: 'Bonding cables, clips & strip', labelDv: 'ބޮންޑިންގް ކޭބަލްސް، ކްލިޕްސް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true, specialWidget: 'bonding_reels' },
    { key: 'hd_ref_lanyard', section: 'B', labelEn: 'Lanyard cables & clip', labelDv: 'ލޭންޔާޑް ކޭބަލްސް އަދި ކްލިޕް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
    { key: 'hd_ref_hose_reel', section: 'B', labelEn: 'Hose reel rewind', labelDv: 'ހޯސް ރީލް ރީވައިންޑް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
    { key: 'hd_ref_dump_tank', section: 'B', labelEn: 'Dump tank', labelDv: 'ޑަމްޕް ޓޭންކް', actionEn: 'Empty Out', actionDv: 'ހުސްކުރުން' },
    { key: 'hd_ref_fuelling_hose', section: 'B', labelEn: 'Fuelling hose-cuts, cracks, abrasion & slip marks', labelDv: 'ތެޔޮއަޅާ ހޮޅި ކެޑުން، ރެނދު އަދި ސްލިޕް މާރކް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
    { key: 'hd_ref_sampling_kit', section: 'B', labelEn: 'Sampling kit', labelDv: 'ސާމްޕްލިންގް ކިޓް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' },
    { key: 'hd_ref_eyewash_spill', section: 'B', labelEn: 'Emergency eye wash bottles & Spill kit', labelDv: 'އިމަޖެންސީ އައި ވޮޝް އަދި ސްޕިލް ކިޓް', actionEn: 'Check', actionDv: 'ޗެކްކުރުން' },
    { key: 'hd_ref_nozzle_leaks', section: 'B', labelEn: 'Nozzle stowage & Dustcaps', labelDv: 'ނޮޒްލް ހޯލްޑަރ އަދި ޑަސްޓްކެޕްސް', actionEn: 'Leaks', actionDv: 'ލީކްވޭތޯ ބެލުން' },
    { key: 'hd_ref_fire_ext', section: 'B', labelEn: 'Fire Extinguisher seals & gauges', labelDv: 'އަލިފާން ނިއްވާފުޅި ސީލް އަދި ގޭޖް', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން', critical: true },
    { key: 'hd_ref_cleanliness', section: 'B', labelEn: 'Cleanliness', labelDv: 'ސާފްތާހިރުކަން', actionEn: 'Check condition', actionDv: 'ޗެކްކުރުން' }
  );

  return list;
};

/**
 * Resolves exact MACL OM-001 checklist configuration for any RF, HD, or DT vehicle ID.
 * Honors exact per-vehicle fleet differences including RF-16 & RF-17 AdBlue Level,
 * warning-light color schemes, DP Limiting Reset, Fuelling Platform, and Bonding Reels.
 */
export function getVehicleQcProfile(rawEquipmentId: string): VehicleQcProfile {
  const eqId = (rawEquipmentId || '').trim().toUpperCase();

  // ── Hydrant Dispensers (HD-01 .. HD-09) ──────────────────────────────────
  if (eqId.startsWith('HD')) {
    const isHd01 = eqId === 'HD-01' || eqId === 'HD-1';
    const isHd04 = eqId === 'HD-04' || eqId === 'HD-4';
    const bondingReels = isHd01
      ? ['Rear Left', 'Rear Right']
      : isHd04
      ? ['Front Left', 'Front Right']
      : ['Front Left', 'Front Right', 'Rear Right'];

    return {
      equipmentId: eqId,
      category: 'HD',
      formNumber: 'OM-001',
      hasAdBlue: true, // combined in item #2 "Diesel & Engine Oil, & Adblue level"
      hasFuellingPlatform: true,
      hasDpLimitingReset: !isHd04,
      hasDefuelingAndBottomOverrideSeals: false,
      warningLights: WARNING_LIGHTS_STANDARD,
      bondingReels,
      automotiveItems: HD_AUTO_ITEMS,
      refuelingItems: buildHdRefuelItems(!isHd04),
    };
  }

  // ── Diesel Trucks (DT-01 .. DT-02) ───────────────────────────────────────
  if (eqId.startsWith('DT')) {
    return {
      equipmentId: eqId,
      category: 'DT',
      formNumber: 'OM-001',
      hasAdBlue: false,
      hasFuellingPlatform: false,
      hasDpLimitingReset: false,
      hasDefuelingAndBottomOverrideSeals: false,
      warningLights: [],
      bondingReels: [],
      automotiveItems: [
        RF_AUTO_CATALOG.bodywork,
        RF_AUTO_CATALOG.engine_oil,
        RF_AUTO_CATALOG.radiator,
        RF_AUTO_CATALOG.diesel,
        RF_AUTO_CATALOG.tyres,
        RF_AUTO_CATALOG.oil_air_pressure,
        RF_AUTO_CATALOG.lights_wipers,
        RF_AUTO_CATALOG.horn_mirrors,
        RF_AUTO_CATALOG.alternator,
        RF_AUTO_CATALOG.wheel_nuts,
        RF_AUTO_CATALOG.steering,
        RF_AUTO_CATALOG.gears,
        RF_AUTO_CATALOG.brakes,
        RF_AUTO_CATALOG.exhaust,
      ],
      refuelingItems: [
        RF_REFUEL_CATALOG.hose_swivel_seals,
        RF_REFUEL_CATALOG.pressure_gauges,
        RF_REFUEL_CATALOG.meters,
        RF_REFUEL_CATALOG.leaks,
        RF_REFUEL_CATALOG.fuelling_hose,
        RF_REFUEL_CATALOG.bottom_adapter,
        RF_REFUEL_CATALOG.nozzle_stowage,
        RF_REFUEL_CATALOG.pump,
        RF_REFUEL_CATALOG.eyewash_spill,
        RF_REFUEL_CATALOG.fire_extinguisher,
        RF_REFUEL_CATALOG.cleanliness,
      ],
    };
  }

  // ── Refuellers (RF-02 .. RF-17) ──────────────────────────────────────────
  // RF-13, RF-14, RF-15, RF-16, RF-17 have the dedicated AdBlue Level point (#3)
  const hasAdBlue = ['RF-13', 'RF-14', 'RF-15', 'RF-16', 'RF-17'].includes(eqId);
  const hasFuellingPlatform = !['RF-04', 'RF-13', 'RF-16', 'RF-17'].includes(eqId);
  const hasDpLimitingReset = ['RF-02', 'RF-10', 'RF-11', 'RF-12', 'RF-16', 'RF-17'].includes(eqId);
  const hasDefuelingAndBottomOverrideSeals = !['RF-13', 'RF-14', 'RF-15'].includes(eqId);
  const usesFlashLights = ['RF-04', 'RF-06', 'RF-07', 'RF-16', 'RF-17'].includes(eqId);
  const bondingReels = ['RF-16', 'RF-17'].includes(eqId) ? ['Front Left', 'Front Right'] : [];

  const automotiveItems: QcTemplateItemDef[] = [
    RF_AUTO_CATALOG.bodywork,
    RF_AUTO_CATALOG.engine_oil,
    ...(hasAdBlue ? [RF_AUTO_CATALOG.adblue] : []),
    RF_AUTO_CATALOG.radiator,
    RF_AUTO_CATALOG.diesel,
    RF_AUTO_CATALOG.tyres,
    RF_AUTO_CATALOG.oil_air_pressure,
    RF_AUTO_CATALOG.lights_wipers,
    RF_AUTO_CATALOG.horn_mirrors,
    RF_AUTO_CATALOG.alternator,
    RF_AUTO_CATALOG.wheel_nuts,
    RF_AUTO_CATALOG.steering,
    RF_AUTO_CATALOG.gears,
    RF_AUTO_CATALOG.brakes,
    ...(hasFuellingPlatform ? [RF_AUTO_CATALOG.platform] : []),
    RF_AUTO_CATALOG.exhaust,
  ];

  const refuelingItems: QcTemplateItemDef[] = [
    RF_REFUEL_CATALOG.interlock_seals,
    RF_REFUEL_CATALOG.air_reg_seals,
    RF_REFUEL_CATALOG.warning_lights,
    RF_REFUEL_CATALOG.random_interlock,
    RF_REFUEL_CATALOG.hose_swivel_seals,
    ...(hasDefuelingAndBottomOverrideSeals
      ? [RF_REFUEL_CATALOG.defueling_seals, RF_REFUEL_CATALOG.bottom_override_seal]
      : []),
    RF_REFUEL_CATALOG.pressure_gauges,
    ...(eqId === 'RF-12' && hasDpLimitingReset
      ? [RF_REFUEL_CATALOG.dp_limiting, RF_REFUEL_CATALOG.meters]
      : [RF_REFUEL_CATALOG.meters, ...(hasDpLimitingReset ? [RF_REFUEL_CATALOG.dp_limiting] : [])]),
    RF_REFUEL_CATALOG.leaks,
    RF_REFUEL_CATALOG.bonding,
    RF_REFUEL_CATALOG.hose_reel,
    RF_REFUEL_CATALOG.dump_tank,
    RF_REFUEL_CATALOG.fuelling_hose,
    RF_REFUEL_CATALOG.sampling_kit,
    RF_REFUEL_CATALOG.deadman,
    RF_REFUEL_CATALOG.bottom_adapter,
    RF_REFUEL_CATALOG.nozzle_stowage,
    RF_REFUEL_CATALOG.pump,
    RF_REFUEL_CATALOG.eyewash_spill,
    RF_REFUEL_CATALOG.fire_extinguisher,
    RF_REFUEL_CATALOG.cleanliness,
  ];

  return {
    equipmentId: eqId,
    category: 'RF',
    formNumber: 'OM-001',
    hasAdBlue,
    hasFuellingPlatform,
    hasDpLimitingReset,
    hasDefuelingAndBottomOverrideSeals,
    warningLights: usesFlashLights ? WARNING_LIGHTS_FLASH : WARNING_LIGHTS_STANDARD,
    bondingReels,
    automotiveItems,
    refuelingItems,
  };
}

/**
 * Generates initial empty checklist items for a vehicle profile.
 */
export function buildInitialQcItems(equipmentId: string): QcEquipmentCheckItem[] {
  const profile = getVehicleQcProfile(equipmentId);

  const mapItem = (def: QcTemplateItemDef, idx: number): QcEquipmentCheckItem => {
    const item: QcEquipmentCheckItem = {
      key: def.key,
      section: def.section,
      srNo: idx + 1,
      labelEn: def.labelEn,
      labelDv: def.labelDv,
      actionEn: def.actionEn,
      actionDv: def.actionDv,
      status: 'PENDING',
      remark: '',
      critical: def.critical,
    };

    if (def.specialWidget === 'warning_lights' && profile.warningLights.length > 0) {
      item.meta = {
        warningLights: Object.fromEntries(profile.warningLights.map((w) => [w, false])),
      };
    } else if (def.specialWidget === 'bonding_reels' && profile.bondingReels.length > 0) {
      item.meta = {
        bondingReels: Object.fromEntries(profile.bondingReels.map((r) => [r, false])),
      };
    } else if (def.specialWidget === 'random_interlock') {
      item.meta = { interlockTested: '' };
    }

    return item;
  };

  return [
    ...profile.automotiveItems.map(mapItem),
    ...profile.refuelingItems.map(mapItem),
  ];
}

// ─── Official Check Codes for O-003-I (Officers — Refuellers) ─────────────────
export const O003I_CHECK_CODES = [
  { code: '1', label: '1. Daily Morning (Filter Sump/Inlet & Tank Drain)', tankRequired: true, filterRequired: true },
  { code: '2', label: '2. After Heavy Rains (Tank Only)', tankRequired: true, filterRequired: false },
  { code: '2A', label: '2A. After Vehicle Washing (Tank Only)', tankRequired: true, filterRequired: false },
  { code: '3', label: '3. After Vehicle Loading (Tank Only)', tankRequired: true, filterRequired: false },
  { code: '4', label: '4. Before Refuelling (At Base)', tankRequired: true, filterRequired: true },
  { code: '4A', label: '4A. While Refuelling (Downstream Filter)', tankRequired: false, filterRequired: true },
  { code: '4B', label: '4B. After Refuelling (Filter Sump / Upstream Filter)', tankRequired: false, filterRequired: true },
  { code: '5', label: '5. Before Unloading', tankRequired: true, filterRequired: true },
];

// ─── Official Check Codes for O-003 (HD Operators — Jet A-1 Dispenser QC) ─────
export const O003_HD_CHECK_CODES = [
  { code: '10', label: '10. Daily Morning (Hydrant Dispenser)' },
  { code: '11', label: '11. Before Refueling (At Base)' },
  { code: '11A', label: '11A. While Refueling (Downstream Filter)' },
  { code: '11B', label: '11B. After Refueling (Upstream Filter)' },
  { code: '12', label: '12. Before Unloading' },
  { code: '7', label: '7. After Heavy Rains' },
  { code: '7A', label: '7A. After Vehicle Washing' },
  { code: '8', label: '8. After Filling' },
  { code: '9', label: '9. Shift Change' },
];

// ─── Modern Aviation Fuel Calculations (ASTM D1250 / ASTM D1655 / JIG) ───────

/**
 * Computes Jet A-1 Density corrected to 15°C (ASTM D1250 / API Table 53B approximation for Jet A-1).
 * Automatically handles both kg/m³ (e.g. 798.5) and kg/L (e.g. 0.7985).
 */
export function calculateJetA1DensityAt15C(
  observedDensity?: number | null,
  observedTempC?: number | null
): number | null {
  if (
    observedDensity === null ||
    observedDensity === undefined ||
    observedTempC === null ||
    observedTempC === undefined ||
    Number.isNaN(observedDensity) ||
    Number.isNaN(observedTempC) ||
    observedDensity <= 0
  ) {
    return null;
  }

  // Thermal expansion coefficient for Jet A-1 ≈ 0.00072 kg/L per °C (0.72 kg/m³ per °C)
  const deltaT = observedTempC - 15.0;
  if (observedDensity < 2) {
    // kg/L or g/cm³ format (e.g. 0.7985)
    return Number((observedDensity + 0.00072 * deltaT).toFixed(4));
  }
  // kg/m³ format (e.g. 798.5)
  return Number((observedDensity + 0.72 * deltaT).toFixed(1));
}

export interface JetA1SpecCheck {
  valid: boolean;
  level: 'ok' | 'warning' | 'critical';
  message: string;
}

/**
 * Validates Jet A-1 Density @ 15°C against ASTM D1655 / DEF STAN 91-091 limits (775–840 kg/m³).
 */
export function validateJetA1Density(densityAt15C?: number | null): JetA1SpecCheck | null {
  if (densityAt15C === null || densityAt15C === undefined || Number.isNaN(densityAt15C)) return null;
  const kgM3 = densityAt15C < 2 ? densityAt15C * 1000 : densityAt15C;
  if (kgM3 < 775 || kgM3 > 840) {
    return {
      valid: false,
      level: 'critical',
      message: `Out of Jet A-1 Spec (${kgM3.toFixed(1)} kg/m³ — ASTM D1655 requires 775–840 kg/m³)`,
    };
  }
  return {
    valid: true,
    level: 'ok',
    message: `Within ASTM D1655 Jet A-1 Spec (${kgM3.toFixed(1)} kg/m³)`,
  };
}

/**
 * Validates Jet A-1 Electrical Conductivity against ASTM D1655 / JIG limits (50–600 pS/m).
 */
export function validateJetA1Conductivity(cu?: number | null): JetA1SpecCheck | null {
  if (cu === null || cu === undefined || Number.isNaN(cu)) return null;
  if (cu < 50) {
    return {
      valid: false,
      level: 'critical',
      message: `LOW CONDUCTIVITY (${cu} pS/m < 50 CU) — Static hazard! Report to Supervisor/QC.`,
    };
  }
  if (cu > 600) {
    return {
      valid: false,
      level: 'warning',
      message: `HIGH CONDUCTIVITY (${cu} pS/m > 600 CU) — Above JIG upper limit.`,
    };
  }
  return {
    valid: true,
    level: 'ok',
    message: `Conductivity OK (${cu} pS/m — within 50–600 CU)`,
  };
}

/**
 * Unified Per-Vehicle Daily QC Completion Evaluator.
 * Used identically across Shift Briefing (Daily Section & Fleet Status),
 * Equipment Status, Dashboard, and the QC Checks Hub.
 */
export function evaluateDailyVehicleQcStatus(
  equipmentId: string,
  operationalDate: string,
  equipmentChecks: QcEquipmentCheck[],
  samplingLogs: QcSamplingLog[]
): DailyVehicleQcSummary {
  const eqIdUpper = (equipmentId || '').trim().toUpperCase();
  const category: 'RF' | 'HD' = eqIdUpper.startsWith('HD') ? 'HD' : 'RF';

  // Pick the latest record for this vehicle on the operationalDate
  const matchingEqChecks = (equipmentChecks || [])
    .filter((c) => c.operationalDate === operationalDate && c.equipmentId.toUpperCase() === eqIdUpper)
    .sort((a, b) => (b.updatedAt || b.checkedAt || '').localeCompare(a.updatedAt || a.checkedAt || ''));

  const matchingSampling = (samplingLogs || [])
    .filter((s) => s.operationalDate === operationalDate && s.equipmentId.toUpperCase() === eqIdUpper)
    .sort((a, b) => (b.updatedAt || b.doneAt || '').localeCompare(a.updatedAt || a.doneAt || ''));

  const eqCheck = matchingEqChecks[0];
  const samplingLog = matchingSampling[0];

  const eqSubmitted = Boolean(eqCheck && (eqCheck.status === 'SUBMITTED' || eqCheck.status === 'APPROVED'));
  const eqApproved = Boolean(eqCheck && eqCheck.status === 'APPROVED');
  const eqRejected = Boolean(eqCheck && eqCheck.status === 'REJECTED');
  const eqHasDefect = Boolean(eqCheck && (eqCheck.overallStatus === 'HOLD' || eqCheck.defectCount > 0));

  const sampSubmitted = Boolean(samplingLog && (samplingLog.status === 'SUBMITTED' || samplingLog.status === 'APPROVED'));
  const sampApproved = Boolean(samplingLog && samplingLog.status === 'APPROVED');
  const sampRejected = Boolean(samplingLog && samplingLog.status === 'REJECTED');
  const sampFailed = Boolean(samplingLog && samplingLog.overallResult === 'FAILED_HOLD');

  const completedFormsCount = (eqSubmitted ? 1 : 0) + (sampSubmitted ? 1 : 0);
  const approvedFormsCount = (eqApproved ? 1 : 0) + (sampApproved ? 1 : 0);
  const hasDefectOrHold = eqHasDefect || sampFailed;
  const hasAnySubmission = completedFormsCount > 0 || eqRejected || sampRejected;

  let stage: DailyVehicleQcSummary['stage'] = 'PENDING';

  if (sampFailed || (eqCheck?.overallStatus === 'HOLD')) {
    stage = 'DEFECT_HOLD';
  } else if (eqRejected || sampRejected) {
    stage = 'REJECTED';
  } else if (eqApproved && sampApproved) {
    stage = 'COMPLETED';
  } else if (eqSubmitted && sampSubmitted) {
    stage = 'AWAITING_REVIEW';
  } else if (completedFormsCount === 1) {
    stage = 'IN_PROGRESS';
  }

  return {
    equipmentId: eqIdUpper,
    category,
    stage,
    isFullyCompleted: stage === 'COMPLETED',
    hasAnySubmission,
    hasDefectOrHold,
    equipmentCheck: eqCheck,
    samplingLog,
    completedFormsCount,
    approvedFormsCount,
    totalRequiredForms: 2,
  };
}
