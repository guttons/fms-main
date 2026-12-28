
import { isRouteDomestic } from './utils/airportClassification';

export enum UserRole {
  ADMIN = 'ADMIN',
  ITP_MANAGER = 'ITP_MANAGER',
  DEPOT_MANAGER = 'DEPOT_MANAGER',
  ITP_OFFICER = 'ITP_OFFICER',
  ITP_OPERATOR = 'ITP_OPERATOR',
  ITP_HD_OPERATOR = 'ITP_HD_OPERATOR',
  ITP_SUPERVISOR = 'ITP_SUPERVISOR',
  DEPOT_OPERATOR = 'DEPOT_OPERATOR',
  EXECUTIVE = 'EXECUTIVE',
  COMMERCIAL = 'COMMERCIAL',
  FINANCE = 'FINANCE',
  FUEL_MANAGEMENT = 'FUEL_MANAGEMENT',
  CUSTOMER = 'CUSTOMER',
  MACL_MANAGEMENT = 'MACL_MANAGEMENT',
  FUEL_ADMINISTRATION = 'FUEL_ADMINISTRATION'
}

export enum EquipmentType {
  REFUELLER = 'Refueller',
  HYDRANT_DISPENSER = 'Hydrant Dispenser',
  DIESEL_TRUCK = 'Diesel Truck',
  HYDRANT_SERVICE = 'Hydrant Service'
}

export enum EquipmentStatus {
  AVAILABLE = 'Available',
  IN_USE = 'In Use',
  MAINTENANCE = 'Maintenance',
  OUT_OF_SERVICE = 'Out of Service',
  REFUELLING = 'Refuelling'
}

export interface MaintenanceDetails {
  jobType: 'MAINTENANCE' | 'BREAKDOWN' | 'ROUTINE SERVICE' | 'MAINTENANCE WORK';
  description: string;
  actionRequiredBy: 'FUEL' | 'PROCUREMENT' | 'MECHANICAL' | 'FUEL MAINTENANCE';
  breakdownDate: string; // YYYY-MM-DD
  expectedReturnDate: string; // YYYY-MM-DD
}

export interface Equipment {
  id: string;
  name: string;
  type: EquipmentType;
  status: EquipmentStatus;
  currentVolume: number;
  maxCapacity: number;
  lastUpdated: string;
  maintenanceDetails?: MaintenanceDetails;
}

export interface User {
  id: string;
  name: string;
  role: UserRole;
  avatar: string;
  designation?: string;
}

export interface StaffMember {
  id: string;
  name: string;
  role: UserRole;
  employeeId: string;
  phone?: string;
  email?: string;
  designation?: string;
  status: 'active' | 'inactive';
  joinDate: string;
  avatar?: string;
  currentStatus?: 'ONLINE' | 'ON_JOB' | 'IDLE' | 'OFFLINE' | 'ON_BREAK';
  currentJobId?: string;
  currentVehicleId?: string;
  lastActiveAt?: string;
  currentLocation?: { lat: number; lng: number; accuracy: number; updatedAt: string; };
}

export enum FuelType {
  JET_A1 = 'Jet A-1',
  DIESEL = 'Diesel',
  PETROL = 'Petrol'
}

export interface Tank {
  id: string;
  name: string;
  type: FuelType;
  capacity: number;
  currentLevel: number; // Liters
  safeMinLevel: number;
  lastUpdated: string;
  status?: 'ACTIVE' | 'STANDBY' | 'RECEIVING' | 'SETTLING' | 'ISOLATED' | 'MAINTENANCE';
}

export interface FlightJob {
  id: string;
  flightNumber: string;
  aircraftReg: string;
  aircraftType: string;
  stand: string;
  sta?: string;
  eta?: string;
  std?: string;
  assignedTo?: string; // User ID
  assignedOfficer?: string; // Officer User ID for Refueller
  assignedTeam?: string; // Team ID for Domestic/Refueller
  equipmentUsage?: 'HYDRANT' | 'REFUELLER';
  estimatedFuel?: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | string;
  vehicleId?: string;
  remarks?: string;
  deliveryNumber?: string;
  pitNumber?: string;
  route?: string;
  isAdhoc?: boolean;
  isDomestic?: boolean;
  date?: string;
  isVirtual?: boolean;
  type?: 'arrival' | 'departure';
  fidsStatus?: string;
  landed_alert_sent?: boolean;
  eta_alert_15_sent?: boolean;
  eta_alert_5_sent?: boolean;
  tobt?: string;                 // Target Off-Block Time (DEP STD change)
  frtAirline?: string;           // Fuel Request Time - Airline
  frtAocc?: string;              // Fuel Request Time - AOCC
  frtFor?: string;               // Fuel Requested For Time
  timestampClearance?: string;   // Ramp clearance / safety zone exit
  co?: string;
  operatorName?: string;
  userEditedAircraftType?: boolean;
}

export interface FlightLog {
  id: string;
  flightNumber: string;
  aircraftReg: string;
  aircraftType: string;
  stand: string;
  operatorId: string;
  vehicleId: string; // From Mobile_Equipment Table
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  deliveryNumber?: string;
  pitNumber?: string;
  operationalDate?: string;
  logType?: 'FLIGHT' | 'SEAPLANE' | 'FILLING_STATION' | 'MARINE' | 'BRIDGING' | 'INTERNAL';
  equipmentUsage?: 'HYDRANT' | 'REFUELLER';
  
  // Timing & Planning Milestones
  std?: string;                   // Scheduled Time of Departure
  tobt?: string;                  // Target Off-Block Time
  frtAirline?: string;            // Fuel Request Time - Airline
  frtAocc?: string;               // Fuel Request Time - AOCC
  frtFor?: string;                // Fuel Requested For Time

  // Granular Timestamps
  timestampArrived?: string;      // Arrived at Stand
  timestampPosition?: string;     // Positioned at Aircraft
  timestampStart?: string;        // Commenced Pumping (INITIAL SET)
  timestampInitialEnd?: string;   // Initial Stop (INITIAL END)
  timestampFinalStart?: string;   // Top-up Start (FINAL SET - Optional)
  timestampFinalEnd?: string;     // Final Stop / Completed (FINAL END / FUEL END)
  timestampClearance?: string;    // Documents signed, leaving safety zone (CLEARANCE)

  // Metering
  meterOpen?: number;
  meterClose?: number;
  volume: number;
  psi?: number;
  lpm?: number;
  
  // QC (JIG Compliance)
  panelCheck: boolean;        // Panel Closed?
  walkAroundCheck: boolean;   // Walk Around Done?
  appearanceCheck: boolean;   // Clear & Bright?
  waterCheck: boolean;        // Water/Sediments Free?
  remarks?: string;
  co?: string;
  isAdhoc?: boolean;
  route?: string;
  isDomestic?: boolean;
  intDom?: string;
  airline?: string;
  officer?: string;
  operatorName?: string;
  tacticalOperator?: string;
  destination?: string;
  paymentType?: string;
  cashRate?: number;
  cashRateCurrency?: 'USD' | 'MVR';
  cashTotalAmount?: number;
  created_at?: string;

  // Digital Signature & Declaration of Acknowledgment
  signatureDataUrl?: string;
  signerName?: string;
  signerDesignation?: string;
  signerEmail?: string;
  signedAt?: string;
  declarationConfirmed?: boolean;
  invoiceHtml?: string;
  invoiceSavedAt?: string;
}

export interface BridgingLog {
  id: string;
  sourceTankId: string;
  vehicleId: string;
  volume: number;
  startTime: string;
  endTime: string;
  visualCheckPassed: boolean;
  cwdCheckPassed: boolean;
  density?: number;
  temperature?: number;
  operatorId: string;
  date?: string;
  co?: string;
}

export interface ForecastScenario {
  id: string;
  name: string; // Nominal, Upper, Lower
  description: string;
  data: { day: string; stockLevel: number; threshold: number }[];
}

export interface Alert {
  id: string;
  severity: 'low' | 'medium' | 'critical' | 'warning';
  message: string;
  timestamp: string;
  acknowledged: boolean;
  acknowledgedAt?: string;
  acknowledged_at?: string;
  acknowledgedBy?: string;
  targetRole?: UserRole;
  alertType?: string;
  flightNumber?: string;
  /** Operational date (YYYY-MM-DD) the alert belongs to — used to filter out previous-day alerts */
  flightDate?: string;
  assignedStaffId?: string;
  metadata?: any;
  senderId?: string;
  senderName?: string;
}

export interface Vessel {
  id: string;
  name: string;
  imo?: string;
  flag?: string;
  status: 'active' | 'inactive';
  created_at?: string;
}

export interface ShipmentData {
  id: string;
  shipmentNumber: string;
  shipmentNoCode?: string;
  vessel: string;
  arrivalDate: string;
  isConfirmed: boolean;
  isCancelled?: boolean;
  orderQtyMt: number;
  averageSales: number;
  deadStock: number;
  fuelType?: FuelType;
  status?: 'PLANNED' | 'CONFIRMED' | 'IN_TRANSIT' | 'BERTHED' | 'DISCHARGING' | 'SETTLING' | 'COMPLETED' | 'DELAYED' | 'CANCELLED';
  dischargedLiters?: number;
  dischargeRateLph?: number;
  targetTankIds?: string[];
}

export interface AirlineMaster {
  id: string;
  name: string;
  iataCode?: string;
  icaoCode?: string;
  category?: 'INT' | 'DOM';
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface FlightMaster {
  id: string;
  airlineId: string;
  airlineName: string;
  flightNumber: string;
  route?: string;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AircraftMaster {
  id: string;
  airlineId: string;
  airlineName: string;
  aircraftReg: string;
  aircraftType: string;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AirlineHierarchyNode {
  airline: AirlineMaster;
  flights: FlightMaster[];
  aircrafts: AircraftMaster[];
}

export interface InternationalSchedule {
  id: string;
  flightNumber: string;
  airlineCode?: string;
  airlineName: string;
  origin: string;
  destination: string;
  sta: string; // Scheduled Time Arrival HH:mm
  std: string; // Scheduled Time Departure HH:mm
  daysOfWeek: number[]; // 1=Mon, 2=Tue ... 7=Sun
  aircraftType: string;
  estimatedUpliftLiters: number;
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string;   // YYYY-MM-DD
  isActive: boolean;
  isDomestic?: boolean;
  season?: string;
  uploadedAt: string;
  uploadedBy?: string;
  sourceFilename?: string;
}

export type CrossCheckStatus = 'MATCHED' | 'RETIMED' | 'AIRCRAFT_SWAP' | 'UNSCHEDULED_ADDITION' | 'CANCELLED_OR_MISSING';

export interface ScheduleCrossCheckResult {
  id: string;
  date: string;
  flightNumber: string;
  airlineName: string;
  origin?: string;
  destination?: string;
  route?: string;
  status: CrossCheckStatus;
  isDomestic?: boolean;
  scheduledSta?: string;
  actualSta?: string;
  scheduledStd?: string;
  actualStd?: string;
  scheduledAircraft?: string;
  actualAircraft?: string;
  scheduledUplift?: number;
  timeVarianceMins?: number;
  notes: string;
}

export interface PredictiveUpliftForecast {
  date: string;
  dayName: string;
  scheduledFlightCount: number;
  intFlightCount?: number;
  domFlightCount?: number;
  predictedScheduleUplift: number; // Based on uploaded schedule (departure legs only)
  historicalBaselineUplift: number; // Based on historical logs
  blendedEstimateUplift: number;   // Empirical Bayesian shrinkage hybrid estimate
  intBlendedUplift?: number;
  domBlendedUplift?: number;
  airlineBreakdown: { airline: string; flightCount: number; estimatedUplift: number; scope?: 'INT' | 'DOM' }[];
}

export interface StaffActivityEntry {
  id: string;
  staffId: string;
  activityType: 'LOGIN' | 'LOGOUT' | 'JOB_START' | 'JOB_COMPLETE' | 'LOCATION_UPDATE' | 'ALERT_ACKNOWLEDGED' | 'STATUS_CHANGE' | 'HEARTBEAT';
  activityData?: {
    flightNumber?: string;
    vehicleId?: string;
    stand?: string;
    gpsLat?: number;
    gpsLng?: number;
    previousStatus?: string;
    newStatus?: string;
    [key: string]: any;
  };
  createdAt: string;
}

export const isDomesticFlight = (flight: any): boolean => {
  if (!flight) return false;
  return isRouteDomestic({
    destination: flight.destination,
    origin: flight.origin,
    route: flight.route,
    flightNumber: flight.flightNumber,
    airlineName: flight.airlineName,
    airline: flight.airline,
    isDomestic: flight.isDomestic,
    intDom: flight.intDom,
    flightCategory: flight.flightCategory,
    category: flight.category,
    id: flight.id,
  });
};

export const isAdhocFlight = (flight: any, briefingInfo?: any): boolean => {
  if (!flight) return false;
  if (flight.isAdhoc === true) return true;
  if (flight.flightCategory && String(flight.flightCategory).toLowerCase() === 'adhoc') return true;
  if (flight.category && String(flight.category).toLowerCase() === 'adhoc') return true;
  if (typeof flight.id === 'string' && (flight.id.startsWith('ah-') || flight.id.startsWith('ah'))) return true;
  const cleanNo = (flight.flightNumber || '').replace(/\s+/g, '').toLowerCase();
  if (cleanNo && briefingInfo?.staffAssignments?.adhocFlights) {
    return (briefingInfo.staffAssignments.adhocFlights || []).some(
      (af: any) => (af?.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanNo
    );
  }
  return false;
};

export const cleanRemarks = (rawRemarks?: string | null): string => {
  if (!rawRemarks) return '';
  const trimmed = String(rawRemarks).trim();
  if (!trimmed || trimmed === '-' || trimmed === 'N/A' || trimmed.toLowerCase() === 'no operational remarks.') return '';
  // Filter out automated migration string "Customer: ..." which was not entered by users
  if (/^Customer\s*:\s*/i.test(trimmed)) {
    const afterCustomer = trimmed.replace(/^Customer\s*:\s*[^;,|.\n]*/i, '').trim();
    const remaining = afterCustomer.replace(/^[,;|\-\s]+/, '').trim();
    return remaining;
  }
  return trimmed;
};

export type DelaySource = 
  | 'INTERNATIONAL (AOCC/AIRLINE)'
  | 'DOMESTIC (AOCC)'
  | 'INT/DOM (MALDIVIAN)'
  | string;

export interface DelayLog {
  id: string;
  date: string;                     // Operational date YYYY-MM-DD
  delayFrom: DelaySource;           // Dropdown: 'INTERNATIONAL (AOCC/AIRLINE)', 'DOMESTIC (AOCC)', 'INT/DOM (MALDIVIAN)'
  operator: string;                 // Airline / Operator name
  flightNumber: string;             // Flight Number e.g. EK652, Q2 104
  delayCode: string;                // IATA / AOCC Delay Code e.g. 93, 31, 89
  delayReason: string;              // Delay explanation / reason
  remarks?: string;                 // Remarks sent from AOCC / Airline
  fuelTeam?: string;                // Fuel team / crew / vehicle involved
  fuelTeamComment?: string;         // Fuel team's investigation / defense response
  dutyInCharge?: string;            // Duty Officer / Manager in charge
  status?: 'PENDING' | 'RESPONDED' | 'DISPUTED' | 'ACCEPTED';
  flightLogId?: string;             // Linked Flight Log ID for turnaround cross-check
  createdAt?: string;
  updatedAt?: string;
}

export interface SystemActivityLog {
  id: string;
  user_id: string;
  user_name: string;
  user_role: string;
  employee_id?: string | null;
  module: string;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_label?: string | null;
  description: string;
  before_state?: Record<string, any> | null;
  after_state?: Record<string, any> | null;
  metadata?: Record<string, any> | null;
  session_id?: string | null;
  ip_address?: string | null;
  user_agent?: string | null;
  created_at: string;
}

export type TicketCategory = 'JET_A1' | 'MGO' | 'PAPER_OFFLINE';

export interface TicketSequenceConfig {
  category: TicketCategory;
  isAutoEnabled: boolean;
  prefix: string;
  formatPattern: string; // e.g. '{PREFIX}{NUMBER}', '{PREFIX}D-{NUMBER}', '{PREFIX}P-{NUMBER}'
  paddingLength: number;
  currentNumber: number;
  minNumber: number;
  maxNumber: number;
  description?: string;
  lastGeneratedTicket?: string;
  lastGeneratedAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

// ─── Aviation Quality Control (QC) Check Forms (OM-001, O-003-I, O-003) ───────

export type QcLanguageMode = 'en' | 'dv' | 'bilingual';
export type QcWorkflowStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
export type QcItemState = 'OK' | 'DEFECTIVE' | 'NA' | 'PENDING';
export type QcEquipmentCategory = 'RF' | 'HD' | 'DT';
export type QcSamplingFormType = 'RF_OFFICER_O003I' | 'HD_OPERATOR_O003';
export type QcWaterObservation = 'Bright' | 'Traces' | 'Cloudy';
export type QcSedimentObservation = 'Clean' | 'Slight' | 'Particulate';
export type QcPassFailNa = 'OK' | 'NOT_OK' | 'NA';

export interface QcEquipmentCheckItem {
  key: string;
  section: 'A' | 'B';
  srNo: number;
  labelEn: string;
  labelDv?: string;
  actionEn: string;
  actionDv?: string;
  status: QcItemState;
  remark?: string;
  critical?: boolean;
  meta?: {
    warningLights?: Record<string, boolean>;
    bondingReels?: Record<string, boolean>;
    interlockTested?: string;
  };
}

export interface QcEquipmentCheck {
  id: string;
  operationalDate: string; // YYYY-MM-DD (MVT)
  shift: 'Morning' | 'Evening' | 'Night';
  equipmentId: string;
  equipmentCategory: QcEquipmentCategory;
  formNumber: string; // 'OM-001'
  languageMode: QcLanguageMode;
  items: QcEquipmentCheckItem[];
  overallStatus: 'PASS' | 'DEFECT_REPORTED' | 'HOLD';
  defectCount: number;
  defectSummary?: string;
  status: QcWorkflowStatus;
  assignedOperatorId?: string;
  assignedOperatorName?: string;
  checkedById?: string;
  checkedByName?: string;
  checkedByRc?: string;
  checkedByDesignation?: string;
  checkedBySignature?: string;
  checkedAt?: string;
  reviewedById?: string;
  reviewedByName?: string;
  reviewedByRc?: string;
  reviewedByRole?: string;
  reviewedBySignature?: string;
  reviewedAt?: string;
  reviewNotes?: string;
  qcUnitReviewedBy?: string;
  qcUnitReviewedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface QcDrainSample {
  applicable: boolean;
  sampleSource: string;
  water: QcWaterObservation | '';
  sediments: QcSedimentObservation | '';
  swdCheck: QcPassFailNa | '';
  qtyFlushedLtrs?: number | string;
  finalSampleCB: 'OK' | 'NOT_OK' | '';
}

export interface QcHdSampleData {
  sampleSource: string;
  water: QcWaterObservation | '';
  sediments: QcSedimentObservation | '';
  swdCheck: QcPassFailNa | '';
  qtyFlushedLtrs?: number | string;
  finalSampleCB: 'OK' | 'NOT_OK' | '';
  settlingFrom?: string;
  settlingTo?: string;
}

export interface QcSamplingLog {
  id: string;
  formType: QcSamplingFormType;
  formNumber: 'O-003-I' | 'O-003';
  operationalDate: string; // YYYY-MM-DD
  monthKey: string;        // YYYY-MM
  dayOfMonth: number;      // 1..31
  shift: 'Morning' | 'Evening' | 'Night';
  checkTime: string;       // HH:MM MVT
  equipmentId: string;
  equipmentCategory: 'RF' | 'HD';
  checkCode: string;
  // O-003-I (Refuellers — filled by ITP Officers)
  tankDrain?: QcDrainSample;
  filterDrain?: QcDrainSample;
  // O-003 (Hydrant Dispensers — filled by HD Operators)
  hdSample?: QcHdSampleData;
  // Control Checks (JIG / ASTM D1250 / ASTM D1655)
  observedDensity?: number | null;
  observedTempC?: number | null;
  densityAt15C?: number | null;
  conductivityCu?: number | null;
  overallResult: 'C&B_PASS' | 'REFLUSHED_PASS' | 'FAILED_HOLD';
  remarks?: string;
  status: QcWorkflowStatus;
  assignedStaffId?: string;
  doneById?: string;
  doneByName?: string;
  doneByRc?: string;
  doneByDesignation?: string;
  doneBySignature?: string;
  doneAt?: string;
  reviewedById?: string;
  reviewedByName?: string;
  reviewedByRc?: string;
  reviewedByRole?: string;
  reviewedBySignature?: string;
  reviewedAt?: string;
  reviewNotes?: string;
  qcUnitReviewedBy?: string;
  qcUnitReviewedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type DailyVehicleQcStage =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'AWAITING_REVIEW'
  | 'COMPLETED'
  | 'DEFECT_HOLD'
  | 'REJECTED';

export interface DailyVehicleQcSummary {
  equipmentId: string;
  category: 'RF' | 'HD';
  stage: DailyVehicleQcStage;
  isFullyCompleted: boolean;
  hasAnySubmission: boolean;
  hasDefectOrHold: boolean;
  equipmentCheck?: QcEquipmentCheck;
  samplingLog?: QcSamplingLog;
  completedFormsCount: number; // 0, 1, or 2
  approvedFormsCount: number;  // 0, 1, or 2
  totalRequiredForms: number;  // 2 (OM-001 + Daily Sampling)
}

// ============================================================================
// Shift Briefing Handover Sign-Off, Signed PDF Archive & Flight Carry-Forward
// ============================================================================

export type ShiftName = 'Morning' | 'Evening' | 'Night';

export type CarryForwardReason =
  | 'DELAYED'
  | 'IN_PROGRESS'
  | 'INCOMPLETE'
  | 'TECHNICAL_HOLD'
  | 'OTHER';

export interface CarriedForwardFlight {
  id: string;
  flightId: string;
  flightNumber: string;
  category: 'intl' | 'domestic' | 'adhoc';
  aircraftReg?: string;
  aircraftType?: string;
  stand?: string;
  route?: string;
  destination?: string;
  sta?: string;
  eta?: string;
  std?: string;
  revisedStd?: string;
  originalDate: string;
  sourceDate: string;
  sourceShift: ShiftName;
  targetDate: string;
  targetShift: ShiftName;
  statusAtHandover: string;
  reason: CarryForwardReason;
  handoverNote?: string;
  assignedTo?: string;
  assignedOfficer?: string;
  assignedTeam?: string;
  vehicleId?: string;
  equipmentUsage?: 'HYDRANT' | 'REFUELLER';
  co?: string;
  operatorName?: string;
  isDomestic?: boolean;
  isAdhoc?: boolean;
  carriedById: string;
  carriedByName: string;
  carriedAt: string;
}

export interface BriefingHandoverSigner {
  staffId: string;
  name: string;
  employeeId?: string;
  designation?: string;
  role?: string;
  signatureDataUrl: string;
  signedAt: string;
  notes?: string;
  shiftLabel: string;
  verifiedVia?: 'SESSION' | 'COUNTER_SIGN_PASSWORD' | 'COUNTER_SIGN_CANVAS';
}

export type BriefingHandoverStatus =
  | 'DRAFT'
  | 'PENDING_INCOMING'
  | 'PENDING_OUTGOING'
  | 'SIGNED';

/**
 * Lightweight summary metadata stored inside shift_briefing_info.staff_assignments.handoverSignOff
 * (NEVER stores pdfBase64 to avoid bloating shift_briefing_info or exceeding localStorage quota).
 */
export interface BriefingHandoverSummary {
  id: string;
  status: BriefingHandoverStatus;
  revision: number;
  previousShiftDate: string;
  previousShift: ShiftName;
  outgoing?: BriefingHandoverSigner;
  incoming?: BriefingHandoverSigner;
  pdfFilename?: string;
  pdfSizeBytes?: number;
  pdfSha256?: string;
  pdfGeneratedAt?: string;
  pdfStoragePath?: string;
  savedToDb?: boolean;
}

export interface BriefingSnapshotStaffEntry {
  name: string;
  employeeId?: string;
  designation?: string;
  role?: string;
}

export interface BriefingSnapshotData {
  operationalDate: string;
  shift: ShiftName;
  previousShiftDate: string;
  previousShift: ShiftName;
  info: { text: string; type: string; isHighAlert?: boolean }[];
  dieselNeeds: string[];
  remarks: string;
  attendees: string[];
  dutyAttendance?: Record<string, boolean>;
  staffStatuses: Record<string, string>;
  activeOperators: string[];
  activeOfficers: string[];
  hydrantOpsOfficers: string[];
  dutySupervisors: string[];
  shiftInCharges: string[];
  domesticTeams: { id: string; name: string; op1: string; op2: string }[];
  equipmentAssignments: Record<string, { op1: string; op2: string }>;
  dieselAssignments: Record<string, { op1: string; op2: string }>;
  stockAssignment: { staffId: string };
  jetTransfer: { op1: string; op2: string; enabled: boolean };
  dailyCompleted: string[];
  equipmentSummary: { id: string; type: string; status: string }[];
  intlFlights: any[];
  domesticFlights: any[];
  adhocFlights: any[];
  carriedForwardIn: CarriedForwardFlight[];
  carriedForwardOut: CarriedForwardFlight[];
  vvipFlights?: VvipBriefingEntry[];
  staffDirectory: Record<string, BriefingSnapshotStaffEntry>;
}

export interface VvipBriefingEntry {
  id: string;
  flightNumber: string;
  flightId?: string;
  category?: 'intl' | 'domestic' | 'adhoc';
  aircraftReg?: string;
  stand?: string;
  std?: string;
  fuelCheckTime: string;
  vvipDetails: string;
  fuelCheckCompleted?: boolean;
  fuelCheckCompletedAt?: string;
  fuelCheckCompletedBy?: string;
  addedById?: string;
  addedByName?: string;
  addedAt: string;
}

export type VvipBottleStatus = 'ISSUED' | 'RETURNED' | 'RETAINED' | 'DISPOSED';

export interface VvipSampleBottleRecord {
  id: string;
  operationalDate: string;
  shift: ShiftName;
  bottleNumber: string;
  flightNumber: string;
  vvipDetails: string;
  givenTo: string;
  dutyInchargeId?: string;
  dutyInchargeName: string;
  fuelCheckTime?: string;
  status: VvipBottleStatus;
  issuedAt: string;
  returnedAt?: string;
  returnedBy?: string;
  notes?: string;
  createdById?: string;
  createdByName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ShiftBriefingHandoverRecord {
  id: string;
  operationalDate: string;
  shift: ShiftName;
  previousShiftDate: string;
  previousShift: ShiftName;
  status: BriefingHandoverStatus;
  revision: number;
  outgoing?: BriefingHandoverSigner;
  incoming?: BriefingHandoverSigner;
  briefingSnapshot: BriefingSnapshotData;
  carriedForwardFlights: CarriedForwardFlight[];
  pdfFilename?: string;
  pdfBase64?: string;
  pdfStoragePath?: string;
  pdfSizeBytes?: number;
  pdfSha256?: string;
  pdfGeneratedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

// ============================================================================
// MACL Departmental Internal Fuel Sales (Jet A-1, Diesel, Petrol)
// ============================================================================

export type InternalFuelType = 'JET_A1' | 'DIESEL' | 'PETROL';
export type InternalSaleMethod = 'CREDIT' | 'INTERNAL';
export type InternalSaleService = 'DOM' | 'INTERNAL';
export type InternalSaleSourceStation = 'ITP' | 'LFS' | 'AFS' | 'DEPOT';

export interface InternalFuelSale {
  id: string;
  deliveryNumber: string;
  operationalDate: string; // YYYY-MM-DD
  customerName: string; // Default 'MACL'
  department: string; // e.g. 'HVAC', 'ELECTRICAL', 'WATER SUPPLY', 'POWER HOUSE'
  fuelType: InternalFuelType;
  sourceStation?: InternalSaleSourceStation;
  equipmentId?: string; // '-' when not required
  method: InternalSaleMethod;
  service: InternalSaleService;
  volume: number;
  eqOperator?: string; // '-' when omitted
  officer: string;
  remarks?: string;
  externalLogId?: string;
  externalLogSource?: 'OPERATIONS_LOG' | 'FILLING_STATION_LOG' | 'SUPABASE_ONLY';
  createdById?: string;
  createdByName?: string;
  createdByRole?: string;
  createdAt?: string;
  updatedAt?: string;
}


