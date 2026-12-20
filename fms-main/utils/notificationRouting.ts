import { Alert } from '../types';

export const FULLSCREEN_ALERT_TYPES = new Set([
  'REQUEST_FUELING',
  'NO_FUEL',
  'ALERT_CANCELLED',
  'CREW_ASSIGNED',
  'CREW_UNASSIGNED',
  'ETA_5MIN',
  'ETA_15MIN',
  'LANDED',
]);

export interface AlertRouteTarget {
  targetView: string;
  requiresFullscreen: boolean;
  flightNumber?: string;
  vehicleId?: string;
  alertId?: string;
  qcForm?: string;
  title: string;
  url: string;
}

/**
 * Determines whether an alert warrants launching the Full-Screen Alert overlay
 * immediately upon tap (or when received in foreground).
 */
export function alertRequiresFullScreen(alert: Partial<Alert>): boolean {
  if (!alert) return false;
  if (alert.alertType && FULLSCREEN_ALERT_TYPES.has(alert.alertType)) {
    return true;
  }
  if (alert.severity === 'critical') {
    return true;
  }
  const msg = (alert.message || '').toLowerCase();
  if (msg.includes('high alert') || msg.includes('request fueling') || msg.includes('no fuel required')) {
    return true;
  }
  return false;
}

/**
 * Resolves the exact MACL FMS module view and contextual entity (flight or vehicle)
 * that a notification should deep-link into when tapped.
 */
export function resolveAlertRoute(alert: Partial<Alert> & { id?: string }): AlertRouteTarget {
  const alertType = (alert.alertType || '').toUpperCase();
  const msg = alert.message || '';
  const msgLower = msg.toLowerCase();
  const flightNumber = alert.flightNumber || alert.metadata?.flightNumber || undefined;

  // Extract refueller vehicle ID (e.g. RF-04) if mentioned
  const rfMatch = msg.match(/\b(RF-\d+)\b/i) || msg.match(/\b(HD-\d+)\b/i);
  const vehicleId = alert.metadata?.vehicleId || (rfMatch ? rfMatch[1].toUpperCase() : undefined);

  let targetView = 'dashboard';
  let title = 'FMS Operational Alert';

  if (alertType === 'REQUEST_FUELING') {
    targetView = 'intoplane';
    title = flightNumber ? `REQUEST FUELING: ${flightNumber}` : 'HIGH ALERT: Request Fueling';
  } else if (alertType === 'NO_FUEL') {
    targetView = 'intoplane';
    title = flightNumber ? `NO FUEL REQUIRED: ${flightNumber}` : 'NOTICE: No Fuel Required';
  } else if (alertType === 'ALERT_CANCELLED') {
    targetView = 'intoplane';
    title = flightNumber ? `ALERT CANCELLED: ${flightNumber}` : 'Alert Cancelled';
  } else if (alertType === 'CREW_ASSIGNED') {
    targetView = 'intoplane';
    title = flightNumber ? `FLIGHT ASSIGNED: ${flightNumber}` : 'Flight Assignment';
  } else if (alertType === 'CREW_UNASSIGNED') {
    targetView = 'intoplane';
    title = flightNumber ? `FLIGHT UNASSIGNED: ${flightNumber}` : 'Flight Unassigned';
  } else if (alertType === 'ETA_5MIN') {
    targetView = 'intoplane';
    title = flightNumber ? `ETA 5 MIN: ${flightNumber}` : 'ETA CRITICAL: ~5 Minutes';
  } else if (alertType === 'ETA_15MIN') {
    targetView = 'intoplane';
    title = flightNumber ? `ETA 15 MIN: ${flightNumber}` : 'ETA WARNING: ~15 Minutes';
  } else if (alertType === 'LANDED') {
    targetView = 'intoplane';
    title = flightNumber ? `FLIGHT LANDED: ${flightNumber}` : 'Flight Landed';
  } else if (alertType === 'QC_ASSIGNED') {
    targetView = 'qc-checks';
    title = vehicleId ? `DAILY QC ASSIGNED: ${vehicleId}` : 'Daily QC Check Assigned';
  } else if (alertType === 'QC_REVIEW_REQUIRED') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC REVIEW REQUIRED: ${vehicleId}` : 'QC Review Required';
  } else if (alertType === 'QC_DEFECT_ALERT') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC DEFECT / HOLD: ${vehicleId}` : 'QC Safety Defect Alert';
  } else if (alertType === 'QC_APPROVED') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC APPROVED: ${vehicleId}` : 'QC Check Approved';
  } else if (alertType === 'QC_REJECTED') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC ACTION REQUIRED: ${vehicleId}` : 'QC Check Returned';
  } else if (alertType === 'BRIEFING_HANDOVER') {
    targetView = 'briefing';
    title = 'Shift Handover Sign-Off Required';
  } else if (alertType === 'FLIGHT_CARRIED_FORWARD') {
    targetView = 'briefing';
    title = flightNumber ? `FLIGHT CARRIED FORWARD: ${flightNumber}` : 'Flights Carried Forward to Shift';
  } else if (alertType === 'FORECAST_PR_RAISED') {
    targetView = 'finance';
    title = 'Procurement PR Raised';
  } else if (alertType === 'FORECAST_ADVISORY') {
    targetView = 'forecasting';
    title = 'Live Forecast Advisory';
  } else if (msgLower.includes('qc review') || msgLower.includes('daily equipment check') || msgLower.includes('daily qc') || msgLower.includes('sampling qc')) {
    targetView = 'qc-checks';
    title = vehicleId ? `QC Update: ${vehicleId}` : 'Quality Control Update';
  } else if (msgLower.includes('replenish') || msgLower.includes('bridging') || (vehicleId && vehicleId.startsWith('RF-'))) {
    targetView = 'bridging';
    title = vehicleId ? `Replenishment Request: ${vehicleId}` : 'Refueller Replenishment';
  } else if (msgLower.includes('tank') || msgLower.includes('service tank') || msgLower.includes('ullage')) {
    targetView = 'stock';
    title = 'Tank Farm Alert';
  } else if (msgLower.includes('tanker') || msgLower.includes('vessel') || msgLower.includes('discharge')) {
    targetView = 'marine';
    title = 'Tanker Operations Alert';
  } else if (msgLower.includes('forecast') || msgLower.includes('days of cover')) {
    targetView = 'forecasting';
    title = 'Stock Forecast Alert';
  } else if (msgLower.includes('finance') || msgLower.includes('invoice') || msgLower.includes('swift') || msgLower.includes('procurement')) {
    targetView = 'finance';
    title = 'Finance & Billing Alert';
  } else if (msgLower.includes('schedule') || msgLower.includes('swap')) {
    targetView = 'schedule';
    title = 'Flight Schedule Update';
  } else if (msgLower.includes('equipment') || msgLower.includes('breakdown') || msgLower.includes('maintenance')) {
    targetView = 'equipment';
    title = 'Equipment Status Alert';
  } else if (msgLower.includes('briefing') || msgLower.includes('shift')) {
    targetView = 'briefing';
    title = 'Shift Briefing Update';
  } else if (flightNumber) {
    targetView = 'intoplane';
    title = `Flight Alert: ${flightNumber}`;
  }

  const requiresFullscreen = alertRequiresFullScreen(alert);

  const qcForm =
    alert.metadata?.qcForm ||
    (alertType === 'QC_REVIEW_REQUIRED' ||
    alertType === 'QC_DEFECT_ALERT' ||
    msgLower.includes('qc review') ||
    msgLower.includes('review and sign off')
      ? 'review'
      : undefined);
  const params = new URLSearchParams();
  params.set('view', targetView);
  if (alert.id) params.set('alertId', alert.id);
  if (requiresFullscreen) params.set('fullscreen', '1');
  if (flightNumber) params.set('flight', flightNumber);
  if (vehicleId) params.set('vehicle', vehicleId);
  if (qcForm) params.set('qcForm', qcForm);
  if (alert.alertType) params.set('alertType', alert.alertType);

  return {
    targetView,
    requiresFullscreen,
    flightNumber,
    vehicleId,
    alertId: alert.id,
    qcForm,
    title,
    url: `/?${params.toString()}`,
  };
}

export interface ParsedNotificationIntent {
  view?: string;
  alertId?: string;
  requiresFullscreen: boolean;
  flightNumber?: string;
  vehicleId?: string;
  qcForm?: string;
  alertType?: string;
}

/**
 * Parses a notification deep-link from either window.location.search or
 * a Service Worker `NOTIFICATION_CLICKED` postMessage payload.
 */
export function parseNotificationIntent(
  input: string | Record<string, any> | null | undefined
): ParsedNotificationIntent | null {
  if (!input) return null;

  if (typeof input === 'string') {
    const queryStr = input.includes('?') ? input.slice(input.indexOf('?') + 1) : input.replace(/^\?/, '');
    if (!queryStr) return null;
    const params = new URLSearchParams(queryStr);
    const view = params.get('view') || undefined;
    const alertId = params.get('alertId') || undefined;
    const requiresFullscreen = params.get('fullscreen') === '1' || params.get('fullscreen') === 'true';
    const flightNumber = params.get('flight') || undefined;
    const vehicleId = params.get('vehicle') || undefined;
    const qcForm = params.get('qcForm') || undefined;
    const alertType = params.get('alertType') || undefined;
    if (!view && !alertId && !requiresFullscreen && !flightNumber && !vehicleId) return null;
    return { view, alertId, requiresFullscreen, flightNumber, vehicleId, qcForm, alertType };
  }

  // Object payload from SW postMessage
  const fromUrl = typeof input.url === 'string' ? parseNotificationIntent(input.url) : null;
  const view = input.targetView || fromUrl?.view;
  const alertId = input.alertId || fromUrl?.alertId;
  const requiresFullscreen = Boolean(input.requiresFullscreen ?? fromUrl?.requiresFullscreen);
  const flightNumber = input.flightNumber || input.metadata?.flightNumber || fromUrl?.flightNumber;
  const vehicleId = input.vehicleId || input.metadata?.vehicleId || fromUrl?.vehicleId;
  const qcForm = input.qcForm || input.metadata?.qcForm || fromUrl?.qcForm;
  const alertType = input.alertType || fromUrl?.alertType;

  if (!view && !alertId && !requiresFullscreen && !flightNumber && !vehicleId) return null;
  return { view, alertId, requiresFullscreen, flightNumber, vehicleId, qcForm, alertType };
}

export function getModuleLabel(view: string): string {
  const labels: Record<string, string> = {
    intoplane: 'Into-Plane Operations',
    'qc-checks': 'Quality Control Checks',
    bridging: 'Refueller Loading / Bridging',
    stock: 'Tank Farm & Stock',
    forecasting: 'Live Stock Forecast',
    finance: 'Finance & Procurement',
    schedule: 'Flight Schedules',
    equipment: 'Equipment Status',
    briefing: 'Shift Briefing',
    marine: 'Tanker Discharge',
    dashboard: 'Operations Dashboard',
  };
  return labels[view] || 'Operations Module';
}
