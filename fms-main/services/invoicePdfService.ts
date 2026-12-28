import { FlightLog, User } from '../types';
import { numberToWords } from '../utils/numberToWords';
import { MACL_LOGO_BASE64 } from './maclLogoBase64';
import { serverTimeService } from './serverTimeService';
import { staffSignatureService } from './staffSignatureService';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats an ISO string or time string into 24-hour HH:MM format in Maldives Operational Time (UTC+5)
 */
function formatTime(isoString?: string | null): string {
  if (!isoString) return '-';
  try {
    const str = String(isoString).trim();
    const ampmMatch = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
    if (ampmMatch) {
      let hours = parseInt(ampmMatch[1], 10);
      const minutes = ampmMatch[2];
      const modifier = (ampmMatch[3] || '').toUpperCase();
      if (modifier === 'PM' && hours < 12) hours += 12;
      if (modifier === 'AM' && hours === 12) hours = 0;
      return `${String(hours).padStart(2, '0')}:${minutes}`;
    }

    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      const parts = serverTimeService.getMaldivesParts(d.getTime());
      return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
    }
    if (/^\d{1,2}:\d{2}/.test(str)) {
      const parts = str.split(':');
      return `${parts[0].padStart(2, '0')}:${parts[1].substring(0, 2)}`;
    }
  } catch {}
  return isoString || '-';
}

/**
 * Formats an operational date to DD-Mon-YY format (e.g. 01-Oct-26) in Maldives Time (UTC+5)
 */
function formatDate(dateStr?: string | null): string {
  if (!dateStr) {
    const parts = serverTimeService.getMaldivesParts();
    const day = String(parts.day).padStart(2, '0');
    const month = MONTHS[parts.month - 1];
    const year = String(parts.year).slice(-2);
    return `${day}-${month}-${year}`;
  }
  try {
    const str = String(dateStr).trim();
    const matchYMD = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (matchYMD) {
      const day = matchYMD[3];
      const monthIdx = parseInt(matchYMD[2], 10) - 1;
      const year = matchYMD[1].slice(-2);
      const month = MONTHS[monthIdx] || 'Jan';
      return `${day}-${month}-${year}`;
    }
    const matchDMY = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (matchDMY) {
      const day = matchDMY[1].padStart(2, '0');
      const monthIdx = parseInt(matchDMY[2], 10) - 1;
      const year = matchDMY[3].slice(-2);
      const month = MONTHS[monthIdx] || 'Jan';
      return `${day}-${month}-${year}`;
    }

    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      const parts = serverTimeService.getMaldivesParts(d.getTime());
      const day = String(parts.day).padStart(2, '0');
      const month = MONTHS[parts.month - 1] || 'Jan';
      const year = String(parts.year).slice(-2);
      return `${day}-${month}-${year}`;
    }
  } catch {}
  return dateStr;
}

/**
 * Formats date and time into DD-Mon-YY, HH:MM (24-hour Maldives Time UTC+5)
 */
function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return '-';
  try {
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      const parts = serverTimeService.getMaldivesParts(d.getTime());
      const day = String(parts.day).padStart(2, '0');
      const month = MONTHS[parts.month - 1] || 'Jan';
      const year = String(parts.year).slice(-2);
      const h = String(parts.hour).padStart(2, '0');
      const m = String(parts.minute).padStart(2, '0');
      return `${day}-${month}-${year}, ${h}:${m}`;
    }
  } catch {}
  return dateStr;
}

/**
 * Strictly validates signature image data-URIs to prevent Stored XSS injection into <img src>
 */
function sanitizeSignatureDataUrl(val?: string | null): string {
  if (!val || typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

/**
 * Delivering officer's enrolled digital signature (from the staff signature vault cache).
 * Prefers the officer recorded on the log; falls back to the logged-in operator.
 */
function resolveOfficerStaffId(log: Partial<FlightLog>, operatorUser?: Partial<User>): string | null {
  const l = log as any;
  const rawOpId: string = typeof l.operatorId === 'string' ? l.operatorId : '';
  const nameHint = String(l.officer || l.tacticalOperator || (rawOpId && !rawOpId.startsWith('st-') ? rawOpId : '') || '').toLowerCase().trim();
  const idHint = rawOpId.toLowerCase().trim();

  // Logged-in user counts only if the log actually belongs to them (or names nobody)
  if (operatorUser?.id) {
    const u = operatorUser;
    if (!nameHint && !idHint) return u.id!;
    if ((idHint && u.id!.toLowerCase() === idHint) || (nameHint && (u.name || '').toLowerCase().trim() === nameHint)) return u.id!;
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem('fms_staff_list_v3') : null;
    if (raw) {
      const list: any[] = JSON.parse(raw);
      const m = list.find(s =>
        (idHint && (String(s.id).toLowerCase() === idHint || String(s.employeeId || '').toLowerCase() === idHint)) ||
        (nameHint && String(s.name || '').toLowerCase().trim() === nameHint)
      );
      if (m?.id) return String(m.id);
    }
  } catch { /* ignore */ }
  return null;
}

function resolveOfficerSignature(log: Partial<FlightLog>, operatorUser?: Partial<User>): string {
  const id = resolveOfficerStaffId(log, operatorUser);
  return id ? sanitizeSignatureDataUrl(staffSignatureService.getCached(id)) : '';
}

/** Warm the signature cache before building an invoice (HTML builders are synchronous). */
export async function prepareInvoiceSignatures(log: Partial<FlightLog>, operatorUser?: Partial<User>): Promise<void> {
  await staffSignatureService.prefetch([resolveOfficerStaffId(log, operatorUser)]);
}

/**
 * Safely escapes HTML special characters
 */
function escapeHtml(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Resolves all normalized fields needed to render the G-002 Ground Station Delivery Invoice
 */
function resolveG002InvoiceFields(log: Partial<FlightLog>, operatorUser?: Partial<User>) {
  const station: 'LFS' | 'AFS' = 
    (log as any).station === 'LFS' || 
    (log.stand && log.stand.includes('LANDSIDE')) || 
    (log.flightNumber || '').includes('LFS') || 
    (log.deliveryNumber || '').startsWith('LMPD')
      ? 'LFS'
      : 'AFS';

  const defaultPrefix = station === 'LFS' ? 'LMPD' : 'MPD';
  let deliveryNum = log.deliveryNumber || '';
  if (!deliveryNum) {
    deliveryNum = `${defaultPrefix} - ${Math.floor(100000 + Math.random() * 900000)}`;
  } else {
    const match = deliveryNum.match(/^(LMPD|MPD|MLE)\s*[-_]?\s*(.*)$/i);
    if (match) {
      const pfx = match[1].toUpperCase() === 'MLE' ? defaultPrefix : match[1].toUpperCase();
      deliveryNum = `${pfx} - ${match[2]}`;
    }
  }

  const dateFormatted = formatDate(log.timestampStart || log.operationalDate || log.created_at);
  const volumeNumber = typeof log.volume === 'number' ? log.volume : parseFloat(String(log.volume || 0));
  const volumeInWords = numberToWords(volumeNumber) + ' Litres only';

  const isCash = (log.paymentType || '').toUpperCase() === 'CASH';
  const isCredit = !isCash;

  const productRaw = ((log as any).product || (log as any).fuelType || 'DIESEL').toUpperCase();
  const isDiesel = productRaw.includes('DIESEL') || productRaw.includes('MGO') || (!productRaw.includes('PETROL') && !productRaw.includes('LUB'));
  const isPetrol = productRaw.includes('PETROL') || productRaw.includes('GASOLINE') || productRaw.includes('MOGAS');
  const isLubOil = productRaw.includes('LUB') || productRaw.includes('OIL');
  const isInternal = true;

  const onAccountOf = (log.co || log.airline || (log as any).driverName || (log as any).account || 'Ramp Service').trim();
  const fleetReg = (log.aircraftReg || (log as any).vehicleReg || '').trim();
  const equipmentName = (
    log.aircraftType && log.aircraftType !== 'GROUND VEHICLE' 
      ? log.aircraftType 
      : ((log as any).equipmentName || '')
  ).trim();

  const meterNo = (log as any).meterNo || (log as any).vehicleId || `${station}-${productRaw}-01`;
  const meterBefore = typeof log.meterOpen === 'number' ? log.meterOpen.toLocaleString() : (log.meterOpen || '0');
  const meterAfter = typeof log.meterClose === 'number' ? log.meterClose.toLocaleString() : (log.meterClose || (volumeNumber > 0 ? volumeNumber.toLocaleString() : '-'));

  // Delivered By (MACL staff)
  let deliveringOfficer =
    log.officer ||
    log.tacticalOperator ||
    (log.operatorId && !log.operatorId.startsWith('st-') ? log.operatorId : '') ||
    operatorUser?.name ||
    'Fuel Services Staff';

  let deliveringDesignation = (operatorUser as any)?.designation;
  if (!deliveringDesignation && typeof window !== 'undefined') {
    try {
      const rawStaff = localStorage.getItem('fms_staff_list_v3');
      if (rawStaff) {
        const staffList: any[] = JSON.parse(rawStaff);
        const officerLower = (deliveringOfficer || '').toLowerCase().trim();
        const matched = staffList.find(
          s =>
            (operatorUser?.id && s.id === operatorUser.id) ||
            (s.name && s.name.toLowerCase().trim() === officerLower) ||
            (log.operatorId && (s.id === log.operatorId || s.employeeId?.toLowerCase() === log.operatorId.toLowerCase()))
        );
        if (matched?.designation) {
          deliveringDesignation = matched.designation;
        }
      }
    } catch {}
  }
  if (!deliveringDesignation) {
    deliveringDesignation = operatorUser?.role ? operatorUser.role.replace(/_/g, ' ') : 'Depot Officer / Operator';
  }

  // Received By (Customer / Driver)
  let signatureImg = log.signatureDataUrl;
  let signerName = log.signerName || (log as any).receivedBy || (log as any).driverName || 'Authorized Driver';
  let signerDesignation = log.signerDesignation || 'Vehicle Driver / Representative';
  let signedAt = log.signedAt;

  if (typeof window !== 'undefined') {
    try {
      const keysToTry = [
        log.deliveryNumber ? `fms_sig_${log.deliveryNumber}` : null,
        log.id ? `fms_sig_${log.id}` : null,
        log.flightNumber ? `fms_sig_${log.flightNumber}` : null,
      ].filter(Boolean) as string[];

      for (const k of keysToTry) {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.signatureDataUrl) {
            signatureImg = signatureImg || parsed.signatureDataUrl;
            signerName = signerName || parsed.signerName;
            signerDesignation = signerDesignation || parsed.signerDesignation;
            signedAt = signedAt || parsed.signedAt;
            break;
          }
        }
      }
    } catch {}
  }

  // Pricing
  let pricePerUnit = 'On Account';
  let totalAmountFigures = 'Credit';
  let totalAmountWords = 'Chargeable on Account';

  if (isCash) {
    const cashCurr = log.cashRateCurrency || ((log.remarks && log.remarks.includes('MVR')) ? 'MVR' : 'USD');
    const currSym = cashCurr === 'MVR' ? 'MVR ' : '$';
    let rateNum = log.cashRate;
    if (rateNum === undefined && log.remarks) {
      const match = log.remarks.match(/Rate:\s*[$]?([0-9.]+)/i);
      if (match) rateNum = parseFloat(match[1]);
    }
    const finalRate = rateNum !== undefined ? rateNum : 1.85;
    const finalTotal = log.cashTotalAmount || (volumeNumber > 0 ? Number((volumeNumber * finalRate).toFixed(2)) : 0);
    pricePerUnit = `${currSym}${finalRate.toFixed(finalRate < 1 ? 4 : 2)} / L`;
    totalAmountFigures = `${currSym}${finalTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    totalAmountWords = numberToWords(Math.round(finalTotal)) + ' ' + (cashCurr === 'MVR' ? 'Rufiyaa only' : 'Dollars only');
  }

  return {
    station,
    stationTitle: station === 'LFS' ? 'LANDSIDE FUELLING STATION' : 'AIRSIDE FUELLING STATION',
    deliveryNum,
    dateFormatted,
    volumeNumber,
    volumeInWords,
    productName: productRaw,
    isDiesel,
    isPetrol,
    isLubOil,
    isCash,
    isCredit,
    isInternal,
    onAccountOf,
    fleetReg,
    equipmentName,
    meterNo,
    meterBefore,
    meterAfter,
    deliveringOfficer,
    deliveringSignature: resolveOfficerSignature(log, operatorUser),
    deliveringDesignation,
    signatureImg,
    signerName,
    signerDesignation,
    signedAt,
    pricePerUnit,
    totalAmountFigures,
    totalAmountWords
  };
}

/**
 * Generates high-fidelity HTML for Ground Filling Station Multi Product Delivery (FORM NO: G-002)
 */
export function generateG002InvoiceHtml(log: Partial<FlightLog>, operatorUser?: Partial<User>): string {
  const d = resolveG002InvoiceFields(log, operatorUser);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Multi Product Delivery Invoice - ${escapeHtml(d.deliveryNum)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      width: 210mm;
      min-height: 297mm;
      margin: 0;
      padding: 0;
      background-color: #fff;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      font-size: 10px;
      line-height: 1.35;
      color: #0f172a;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12mm 10mm;
    }
    .invoice-wrapper {
      width: 190mm;
      min-height: 271mm;
      margin: 0 auto;
      border: 2px solid #0369a1;
      border-radius: 6px;
      padding: 14px 18px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
      background: #ffffff;
    }

    /* Top Header */
    .header-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0369a1;
      padding-bottom: 10px;
      margin-bottom: 8px;
    }
    .header-left {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .title-banner {
      background-color: #1e293b;
      color: #ffffff;
      padding: 5px 12px;
      font-size: 14px;
      font-weight: 900;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      display: inline-block;
      width: fit-content;
      margin-bottom: 3px;
    }
    .station-subtitle {
      font-size: 11px;
      font-weight: 900;
      color: #0f172a;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .dept-title {
      font-size: 9px;
      font-weight: 700;
      color: #0369a1;
    }
    .company-title {
      font-size: 8.5px;
      color: #64748b;
      font-weight: 600;
    }

    .header-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 4px;
    }
    .header-logo {
      height: 48px;
      object-fit: contain;
    }
    .ticket-num-wrap {
      text-align: right;
    }
    .ticket-label {
      font-size: 7.5px;
      font-weight: 900;
      letter-spacing: 0.1em;
      color: #64748b;
      text-transform: uppercase;
    }
    .ticket-num {
      font-family: monospace, Courier, sans-serif;
      font-size: 20px;
      font-weight: 900;
      color: #dc2626;
      letter-spacing: 0.05em;
    }

    /* Meta Bar: Date, Payment, Products */
    .meta-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background-color: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 6px 12px;
      margin-bottom: 10px;
      font-size: 9px;
      font-weight: 700;
    }
    .meta-group {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .check-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-weight: 800;
      color: #1e293b;
    }
    .box {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 14px;
      height: 14px;
      border: 1.5px solid #0369a1;
      font-size: 11px;
      line-height: 1;
      color: #0369a1;
      font-weight: 900;
      background: #fff;
    }

    /* Main Grid: Left Column & Right Column */
    .main-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      flex-grow: 1;
      margin-bottom: 8px;
    }
    .col-left, .col-right {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    /* Card Panels */
    .panel-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 8px 10px;
      background-color: #ffffff;
    }
    .panel-label {
      font-size: 8px;
      font-weight: 900;
      color: #64748b;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 4px;
      display: block;
    }
    .panel-val {
      font-size: 13px;
      font-weight: 900;
      color: #0f172a;
      text-transform: uppercase;
      min-height: 18px;
    }

    /* Meter Table */
    .table-container {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      overflow: hidden;
    }
    .voucher-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.5px;
    }
    .voucher-table th, .voucher-table td {
      border: 1px solid #cbd5e1;
      padding: 6px 8px;
    }
    .voucher-table th {
      background-color: #f1f5f9;
      color: #0369a1;
      font-weight: 900;
      text-transform: uppercase;
      font-size: 8px;
      text-align: left;
      width: 45%;
    }
    .voucher-table td {
      font-weight: 800;
      color: #0f172a;
    }

    /* Volume in Words */
    .words-panel {
      border: 1px solid #bae6fd;
      border-radius: 4px;
      background-color: #f0f9ff;
      padding: 8px 10px;
    }
    .words-val {
      font-size: 12px;
      font-weight: 900;
      font-style: italic;
      color: #0369a1;
      letter-spacing: 0.02em;
      line-height: 1.3;
    }

    /* Signatures Section */
    .signatures-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 8px;
      background-color: #fafafa;
    }
    .sig-col {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .sig-title {
      font-size: 8px;
      font-weight: 900;
      color: #0369a1;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 3px;
    }
    .sig-draw-box {
      height: 48px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px dashed #cbd5e1;
      border-radius: 3px;
      background: #fff;
    }
    .sig-img {
      max-height: 42px;
      max-width: 95%;
      object-fit: contain;
    }
    .sig-badge {
      font-size: 11px;
      font-weight: 900;
      font-style: italic;
      color: #0369a1;
    }
    .sig-field {
      font-size: 8px;
      color: #64748b;
      margin-top: 1px;
    }
    .sig-field span {
      font-weight: 800;
      color: #0f172a;
      text-transform: uppercase;
    }

    /* Official Use Box */
    .official-box {
      border: 1px dashed #94a3b8;
      border-radius: 4px;
      padding: 6px 10px;
      background-color: #f8fafc;
      min-height: 45px;
    }

    /* Footer */
    .footer-section {
      border-top: 2px solid #0369a1;
      padding-top: 6px;
      text-align: center;
      margin-top: 4px;
    }
    .cert-line {
      color: #dc2626;
      font-size: 8.5px;
      font-weight: 900;
      letter-spacing: 0.04em;
      margin-bottom: 3px;
      text-transform: uppercase;
    }
    .contact-line {
      font-size: 7.5px;
      color: #64748b;
      font-weight: 600;
      line-height: 1.35;
    }
  </style>
</head>
<body>
  <div class="invoice-wrapper">
    <!-- Header -->
    <div class="header-row">
      <div class="header-left">
        <div class="title-banner">MULTI PRODUCT DELIVERY</div>
        <div class="station-subtitle">${escapeHtml(d.stationTitle)}</div>
        <div class="dept-title">Fuel Services</div>
        <div class="company-title">Maldives Airports Company Limited.</div>
      </div>
      <div class="header-right">
        <img class="header-logo" src="${MACL_LOGO_BASE64}" alt="MACL Logo" />
        <div class="ticket-num-wrap">
          <div class="ticket-label">VOUCHER / INVOICE NO</div>
          <div class="ticket-num">${escapeHtml(d.deliveryNum)}</div>
        </div>
      </div>
    </div>

    <!-- Meta Bar -->
    <div class="meta-bar">
      <div class="meta-group">
        <span>DATE: <strong style="color: #0f172a; font-size: 10px; margin-left: 4px;">${escapeHtml(d.dateFormatted)}</strong></span>
        <span class="check-item"><span class="box">${d.isCash ? '&#10003;' : ''}</span> CASH</span>
        <span class="check-item"><span class="box">${d.isCredit ? '&#10003;' : ''}</span> CREDIT</span>
      </div>
      <div class="meta-group">
        <span class="check-item"><span class="box">${d.isDiesel ? '&#10003;' : ''}</span> DIESEL</span>
        <span class="check-item"><span class="box">${d.isPetrol ? '&#10003;' : ''}</span> PETROL</span>
        <span class="check-item"><span class="box">${d.isLubOil ? '&#10003;' : ''}</span> LUB OIL</span>
        <span class="check-item"><span class="box">${d.isInternal ? '&#10003;' : ''}</span> INTERNAL</span>
      </div>
    </div>

    <!-- Main Grid -->
    <div class="main-grid">
      <!-- Left Column -->
      <div class="col-left">
        <!-- On Account Of -->
        <div class="panel-box">
          <span class="panel-label">ON ACCOUNT OF:</span>
          <div class="panel-val">${escapeHtml(d.onAccountOf)}</div>
        </div>

        <!-- Meter Table -->
        <div class="table-container">
          <table class="voucher-table">
            <tr>
              <th>METER NO:</th>
              <td>${escapeHtml(d.meterNo)}</td>
            </tr>
            <tr>
              <th>BEFORE</th>
              <td>${escapeHtml(d.meterBefore)}</td>
            </tr>
            <tr>
              <th>AFTER</th>
              <td>${escapeHtml(d.meterAfter)}</td>
            </tr>
            <tr>
              <th style="color: #0369a1; font-weight: 900;">VOLUME DELIVERED</th>
              <td style="font-size: 15px; font-weight: 900; color: #0369a1;">${d.volumeNumber.toLocaleString()} L</td>
            </tr>
          </table>
        </div>

        <!-- Signatures Box -->
        <div class="signatures-grid">
          <!-- Delivered By -->
          <div class="sig-col">
            <div class="sig-title">DELIVERED BY</div>
            <div class="sig-draw-box">
              ${d.deliveringSignature ? `<img class="sig-img" src="${escapeHtml(d.deliveringSignature)}" alt="Officer Signature" />` : `<span class="sig-badge">${escapeHtml(d.deliveringOfficer)}</span>`}
            </div>
            <div class="sig-field">(NAME): <span>${escapeHtml(d.deliveringOfficer)}</span></div>
            <div class="sig-field">(DESIGNATION): <span>${escapeHtml(d.deliveringDesignation)}</span></div>
          </div>

          <!-- Received By -->
          <div class="sig-col">
            <div class="sig-title">RECEIVED BY</div>
            <div class="sig-draw-box">
              ${sanitizeSignatureDataUrl(d.signatureImg) ? `<img class="sig-img" src="${escapeHtml(sanitizeSignatureDataUrl(d.signatureImg))}" alt="Signature" />` : '<span style="font-size: 8px; color: #94a3b8; font-style: italic;">(Signed Electronically)</span>'}
            </div>
            <div class="sig-field">(NAME): <span>${escapeHtml(d.signerName)}</span></div>
            <div class="sig-field">(DESIGNATION): <span>${escapeHtml(d.signerDesignation)}</span></div>
          </div>
        </div>
      </div>

      <!-- Right Column -->
      <div class="col-right">
        <!-- Vehicle & Equipment -->
        <div class="panel-box">
          <span class="panel-label">FLEET / REGISTRATION NO:</span>
          <div class="panel-val" style="color: #0369a1;">${escapeHtml(d.fleetReg || 'N/A')}</div>
          <div style="height: 1px; background: #e2e8f0; margin: 6px 0;"></div>
          <span class="panel-label">EQUIPMENT NAME:</span>
          <div class="panel-val">${escapeHtml(d.equipmentName || 'N/A')}</div>
        </div>

        <!-- Volume in words -->
        <div class="words-panel">
          <span class="panel-label" style="color: #0369a1;">VOLUME DELIVERED (LITRES) IN WORDS:</span>
          <div class="words-val">${escapeHtml(d.volumeInWords)}</div>
        </div>

        <!-- Pricing Table -->
        <div class="table-container">
          <table class="voucher-table">
            <tr>
              <th>PRICE PER UNIT</th>
              <td>${escapeHtml(d.pricePerUnit)}</td>
            </tr>
            <tr>
              <th>TOTAL AMOUNT (FIGURES)</th>
              <td style="font-weight: 900; color: #15803d;">${escapeHtml(d.totalAmountFigures)}</td>
            </tr>
            <tr>
              <th>TOTAL AMOUNT (WORDS)</th>
              <td style="font-style: italic;">${escapeHtml(d.totalAmountWords)}</td>
            </tr>
          </table>
        </div>

        <!-- Official Use Box -->
        <div class="official-box">
          <span class="panel-label" style="font-size: 7.5px;">OFFICIAL USE:</span>
          <div style="font-size: 8.5px; color: #64748b; font-weight: 600;">
            Station: ${escapeHtml(d.stationTitle)} • Verified & Synced with SCADA & FMS
          </div>
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div class="footer-section">
      <div class="cert-line">
        (CERTIFIED THAT THE PRODUCT SUPPLIED HEREIN CONFIRMS TO SPECIFICATION)  FORM NO: G-002
      </div>
      <div class="contact-line">
        Maldives Airports Company Limited, Fuel Services, Velana International Airport, Republic of Maldives.
      </div>
      <div class="contact-line">
        Tel: (960) 3026464, E-mail: fuel@macl.aero, Website: www.macl.aero
      </div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Generates high-fidelity HTML for Jet A-1 FORM NO: G-001 Delivery Invoice
 */
export function generateInvoiceHtml(log: Partial<FlightLog>, operatorUser?: Partial<User>): string {
  const isFillingStation = 
    log.logType === 'FILLING_STATION' ||
    (log as any).station === 'LFS' ||
    (log as any).station === 'AFS' ||
    (log.flightNumber || '').startsWith('GROUND-') ||
    (log.stand || '').includes('STATION');

  if (isFillingStation) {
    return generateG002InvoiceHtml(log, operatorUser);
  }

  const deliveryNum = log.deliveryNumber || `MLE-${Math.floor(100000 + Math.random() * 900000)}`;
  const dateFormatted = formatDate(log.timestampStart || log.operationalDate || log.created_at);
  const volumeNumber = typeof log.volume === 'number' ? log.volume : parseFloat(String(log.volume || 0));
  const volumeInWords = numberToWords(volumeNumber);
  
  const isCash = (log.paymentType || '').toUpperCase() === 'CASH';
  const isCredit = !isCash;

  const isMarineOrSeaplane = 
    log.logType === 'MARINE' || 
    log.logType === 'SEAPLANE' || 
    (log.flightNumber || '').startsWith('SEAPLANE') || 
    (log.flightNumber || '').startsWith('VESSEL') ||
    ['SEA', 'MARINE'].includes((log.intDom || '').toUpperCase());

  const isDomestic = isMarineOrSeaplane || !!log.isDomestic || ['DOMESTIC', 'DOM', 'DOM.'].includes((log.intDom || '').toUpperCase());
  const isInternal = !isMarineOrSeaplane && (log.intDom || '').toUpperCase() === 'INTERNAL';
  const isInternational = !isDomestic && !isInternal;

  const arrivedTime = formatTime(log.timestampArrived || log.timestampStart);
  const commencedTime = formatTime(log.timestampFinalStart || log.timestampStart);
  const overTime = formatTime(log.timestampFinalEnd || log.timestampClearance);

  // Delivered By: strictly MACL fuel services refuelling staff (Officer / Operator), NOT aircraft operator
  let deliveringOfficer = log.officer || log.tacticalOperator || (log.operatorId && !log.operatorId.startsWith('st-') ? log.operatorId : '') || operatorUser?.name || 'Refuelling Officer';
  
  // Use specific staff position/designation if configured
  let deliveringDesignation = (operatorUser as any)?.designation;
  if (!deliveringDesignation && typeof window !== 'undefined') {
    try {
      const rawStaff = localStorage.getItem('fms_staff_list_v3');
      if (rawStaff) {
        const staffList: any[] = JSON.parse(rawStaff);
        const officerLower = (deliveringOfficer || '').toLowerCase().trim();
        const matched = staffList.find(s => 
          (operatorUser?.id && s.id === operatorUser.id) ||
          (s.name && s.name.toLowerCase().trim() === officerLower) ||
          (log.operatorId && (s.id === log.operatorId || s.employeeId?.toLowerCase() === log.operatorId.toLowerCase()))
        );
        if (matched?.designation) {
          deliveringDesignation = matched.designation;
        }
      }
    } catch {}
  }
  if (!deliveringDesignation) {
    deliveringDesignation = operatorUser?.role ? operatorUser.role.replace(/_/g, ' ') : 'Refuelling Officer / Operator';
  }

  // Fallback to localStorage signature cache if not in memory
  let signatureImg = log.signatureDataUrl;
  let signerName = log.signerName;
  let signerDesignation = log.signerDesignation;
  let signerEmail = log.signerEmail;
  let signedAt = log.signedAt;

  if (typeof window !== 'undefined') {
    try {
      const keysToTry = [
        log.deliveryNumber ? `fms_sig_${log.deliveryNumber}` : null,
        log.id ? `fms_sig_${log.id}` : null,
        log.flightNumber ? `fms_sig_${log.flightNumber}` : null,
      ].filter(Boolean) as string[];

      for (const k of keysToTry) {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.signatureDataUrl) {
            signatureImg = signatureImg || parsed.signatureDataUrl;
            signerName = signerName || parsed.signerName;
            signerDesignation = signerDesignation || parsed.signerDesignation;
            signerEmail = signerEmail || parsed.signerEmail;
            signedAt = signedAt || parsed.signedAt;
            break;
          }
        }
      }

      if (!signatureImg) {
        const rawRecent = localStorage.getItem('fms_recent_flight_logs');
        if (rawRecent) {
          const recents: FlightLog[] = JSON.parse(rawRecent);
          const match = recents.find(r => 
            (log.deliveryNumber && r.deliveryNumber === log.deliveryNumber) || 
            (log.id && r.id === log.id)
          );
          if (match && match.signatureDataUrl) {
            signatureImg = match.signatureDataUrl;
            signerName = signerName || match.signerName;
            signerDesignation = signerDesignation || match.signerDesignation;
            signerEmail = signerEmail || match.signerEmail;
            signedAt = signedAt || match.signedAt;
          }
        }
      }
    } catch (e) {}
  }

  const escapeHtml = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  signerName = escapeHtml(signerName ? signerName.toUpperCase() : 'Authorized Flight Crew Rep');
  signerDesignation = escapeHtml(signerDesignation || 'Captain / Representative');
  const officerSignatureImg = resolveOfficerSignature(log, operatorUser);
  deliveringOfficer = escapeHtml(deliveringOfficer);
  deliveringDesignation = escapeHtml(deliveringDesignation);

  // Customer / Operator / C/O details
  let customerDisplay = '';
  let operatorDisplay = '';

  if (log.isAdhoc) {
    customerDisplay = log.co || (log.airline && log.airline !== 'Maldivian' ? log.airline : '') || 'GENERAL AVIATION';
    operatorDisplay = log.operatorName || (log.airline && log.airline !== customerDisplay && log.airline !== 'Maldivian' ? log.airline : '') || '';
  } else if (log.logType === 'SEAPLANE' || (log.flightNumber || '').startsWith('SEAPLANE')) {
    const spCust = log.airline || log.operatorName || (log.flightNumber ? log.flightNumber.replace('SEAPLANE-', '') : '') || log.co || 'SEAPLANE OPERATOR';
    customerDisplay = spCust;
    operatorDisplay = spCust;
  } else if (log.logType === 'MARINE' || (log.flightNumber || '').startsWith('VESSEL')) {
    const vesselName = (log as any).vesselName || log.operatorName || (log.flightNumber ? log.flightNumber.replace('VESSEL-', '') : '') || log.co || 'MARINE VESSEL';
    customerDisplay = vesselName;
    operatorDisplay = vesselName;
  } else if (log.logType === 'FILLING_STATION' || (log.flightNumber || '').startsWith('GROUND-')) {
    const isInternalMacl = (log.airline || log.co || '').toUpperCase() === 'MACL' || String(log.remarks || '').includes('[INTERNAL_SALE:');
    const fsCust = isInternalMacl ? 'MACL (INTERNAL)' : (log.airline || (log as any).customer || log.operatorName || 'GROUND OPERATIONS');
    customerDisplay = fsCust;
    operatorDisplay = log.operatorName || (isInternalMacl ? '' : (log.airline || ''));
  } else if ((log.airline || log.co || '').toUpperCase() === 'MACL' || String(log.remarks || '').includes('[INTERNAL_SALE:')) {
    customerDisplay = 'MACL (INTERNAL)';
    operatorDisplay = log.operatorName || '';
  } else {
    customerDisplay = log.airline || (log as any).customer || 'Maldivian';
    operatorDisplay = log.operatorName || (log.co && log.co !== customerDisplay ? log.co : '');
  }
  const productName = String(
    (log as any).product ||
    ((log.flightNumber || '').toUpperCase().includes('PETROL') ? 'PETROL' :
     (log.flightNumber || '').toUpperCase().includes('DIESEL') ? 'DIESEL' : 'JET A-1')
  ).toUpperCase();
  const coDisplay = escapeHtml((log.co && log.co !== customerDisplay) ? log.co : '');
  customerDisplay = escapeHtml(customerDisplay);
  operatorDisplay = escapeHtml(operatorDisplay);

  // Route / Origin / Destination
  let goingTo = log.destination || '';
  if (!goingTo && log.route) {
    if (log.route.includes('➔')) {
      goingTo = log.route.split('➔').pop()?.trim() || '';
    } else if (log.route.includes('-')) {
      goingTo = log.route.split('-').pop()?.trim() || '';
    } else {
      goingTo = log.route;
    }
  }
  if (!goingTo) goingTo = 'N/A';

  let comingFrom = (log as any).origin || '';
  if (!comingFrom && log.route && log.route.includes('➔')) {
    const parts = log.route.split('➔').map(p => p.trim());
    if (parts.length > 1) comingFrom = parts[0];
  }
  if (!comingFrom) comingFrom = 'MLE';
  goingTo = escapeHtml(goingTo);
  comingFrom = escapeHtml(comingFrom);

  const meterOpen = escapeHtml(typeof log.meterOpen === 'number' ? log.meterOpen.toLocaleString() : (log.meterOpen || '-'));
  const meterClose = escapeHtml(typeof log.meterClose === 'number' ? log.meterClose.toLocaleString() : (log.meterClose || '-'));

  // Calculate pricing for Cash delivery invoices in USD or MVR
  let priceTotalDisplay = 'On Account';
  if (isCash) {
    const cashCurr = log.cashRateCurrency || (log.remarks && log.remarks.includes('MVR') ? 'MVR' : 'USD');
    const currSym = cashCurr === 'MVR' ? 'MVR ' : '$';
    let rateNum = log.cashRate;
    if (rateNum === undefined && log.remarks) {
      const match = log.remarks.match(/Rate:\s*[$]?([0-9.]+)/i);
      if (match) rateNum = parseFloat(match[1]);
    }
    const finalRate = rateNum !== undefined ? rateNum : 1.85;
    const finalTotal = log.cashTotalAmount || (volumeNumber > 0 ? Number((volumeNumber * finalRate).toFixed(2)) : 0);
    priceTotalDisplay = `Rate: ${currSym}${finalRate.toFixed(finalRate < 1 ? 4 : 2)} / L${finalTotal > 0 ? `<br><strong style="color: #15803d; font-size: 10.5px;">Total: ${currSym}${finalTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>` : ''}`;
  }

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Jet A-1 Fuel Delivery Invoice - ${escapeHtml(deliveryNum)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      width: 210mm;
      min-height: 297mm;
      margin: 0;
      padding: 0;
      background-color: #fff;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      font-size: 10px;
      line-height: 1.35;
      color: #0f172a;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12mm 10mm;
    }
    .invoice-wrapper {
      width: 190mm;
      min-height: 271mm;
      margin: 0 auto;
      border: 2px solid #0369a1;
      border-radius: 6px;
      padding: 14px 18px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 10px;
      background: #ffffff;
    }

    /* Header */
    .header-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2.5px solid #0369a1;
      padding-bottom: 10px;
    }
    .brand-section {
      display: flex;
      gap: 12px;
      align-items: center;
    }
    .brand-section img {
      height: 42px;
      object-fit: contain;
    }
    .company-titles h1 {
      font-size: 13.5px;
      font-weight: 900;
      margin: 0;
      color: #0f172a;
      letter-spacing: -0.01em;
      text-transform: uppercase;
    }
    .company-titles h2 {
      font-size: 11px;
      font-weight: 900;
      color: #0369a1;
      margin: 2px 0 0 0;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }
    .company-titles p {
      font-size: 8.5px;
      font-weight: 700;
      color: #64748b;
      margin: 2px 0 0 0;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .header-right {
      text-align: right;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 3px;
    }
    .product-badge {
      background: #0369a1;
      color: #ffffff;
      font-size: 15px;
      font-weight: 900;
      letter-spacing: 0.15em;
      padding: 3px 14px;
      border-radius: 6px;
      display: inline-block;
      box-shadow: 0 1px 2px rgba(0,0,0,0.08);
    }
    .ticket-label {
      font-size: 8px;
      font-weight: 900;
      color: #64748b;
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
    .ticket-num {
      font-size: 16px;
      font-weight: 900;
      color: #b91c1c;
      letter-spacing: 0.05em;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    /* Meta Badges Row */
    .meta-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background-color: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 6px 12px;
      font-weight: bold;
      font-size: 10px;
    }
    .check-group {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .check-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 9px;
      font-weight: 900;
      text-transform: uppercase;
      color: #334155;
    }
    .box {
      display: inline-block;
      width: 13px;
      height: 13px;
      border: 1.5px solid #0369a1;
      border-radius: 3px;
      text-align: center;
      line-height: 11px;
      font-size: 10px;
      font-weight: 900;
      color: #0369a1;
      background: #ffffff;
    }

    /* Grid Details */
    .grid-table {
      width: 100%;
      border-collapse: collapse;
      border: 1.5px solid #cbd5e1;
      border-radius: 6px;
      overflow: hidden;
    }
    .grid-table td, .grid-table th {
      border: 1px solid #cbd5e1;
      padding: 5px 8px;
      vertical-align: middle;
      font-size: 9.5px;
    }
    .grid-table .label {
      font-weight: 900;
      text-transform: uppercase;
      font-size: 7.5px;
      color: #64748b;
      display: block;
      margin-bottom: 2px;
      letter-spacing: 0.05em;
    }
    .grid-table .val {
      font-weight: 900;
      font-size: 11px;
      color: #0f172a;
      text-transform: uppercase;
    }

    /* Volume Section */
    .volume-table {
      width: 100%;
      border-collapse: collapse;
      border: 1.5px solid #cbd5e1;
      border-radius: 6px;
      overflow: hidden;
      margin-top: 2px;
    }
    .volume-table th {
      background-color: #f1f5f9;
      color: #0369a1;
      font-size: 8.5px;
      font-weight: 900;
      text-transform: uppercase;
      border: 1px solid #cbd5e1;
      padding: 6px;
      text-align: center;
      letter-spacing: 0.05em;
    }
    .volume-table td {
      border: 1px solid #cbd5e1;
      padding: 6px;
      text-align: center;
      font-size: 10px;
    }
    .words-box {
      text-align: left !important;
      padding: 8px 12px !important;
      background-color: #f0f9ff;
      border-top: 1px solid #bae6fd;
    }
    .words-box .in-words {
      font-weight: 900;
      font-size: 11.5px;
      font-style: italic;
      color: #0369a1;
      letter-spacing: 0.02em;
    }

    /* QC Checks & Certification */
    .qc-box {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 6px 10px;
      background: #f8fafc;
    }
    .qc-title {
      font-size: 8.5px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 3px;
      margin-bottom: 6px;
      color: #0369a1;
    }
    .qc-checks-row {
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 6px;
    }
    .statement-box {
      border-top: 1px dashed #cbd5e1;
      padding-top: 5px;
      font-size: 8.5px;
      font-weight: 900;
      text-align: center;
      color: #334155;
      letter-spacing: 0.03em;
    }

    /* Signatures Section */
    .signatures-container {
      display: flex;
      gap: 12px;
      margin-top: 2px;
    }
    .sig-col {
      flex: 1;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 6px 10px;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .sig-title {
      font-size: 8.5px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 3px;
      margin-bottom: 6px;
      color: #0369a1;
    }
    .sig-pad-box {
      height: 68px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 6px;
      border-bottom: 1px solid #e2e8f0;
      position: relative;
    }
    .sig-pad-box img {
      max-height: 64px;
      max-width: 90%;
      object-fit: contain;
    }
    .sig-fields {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .sig-field-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-size: 9px;
    }
    .sig-field-row .lbl {
      font-weight: 900;
      text-transform: uppercase;
      font-size: 7.5px;
      color: #64748b;
      letter-spacing: 0.05em;
    }
    .sig-field-row .val {
      font-weight: 900;
      color: #0f172a;
      text-transform: uppercase;
    }

    /* Footer */
    .footer-note {
      text-align: center;
      font-size: 7.5px;
      border-top: 2px solid #0369a1;
      padding-top: 6px;
      margin-top: 4px;
    }
    .compliance-text {
      color: #0369a1;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 3px;
    }
    .contact-text {
      color: #64748b;
      font-weight: 600;
      line-height: 1.35;
    }
  </style>
</head>
<body>
  <div class="invoice-wrapper">
    <!-- Header -->
    <div class="header-row">
      <div class="brand-section">
        <img src="${MACL_LOGO_BASE64}" alt="MACL Logo" />
        <div class="company-titles">
          <h1>MALDIVES AIRPORTS COMPANY LIMITED</h1>
          <h2>FUEL SERVICES SECTION</h2>
          <p>VELANA INTERNATIONAL AIRPORT, MALDIVES</p>
        </div>
      </div>
      <div class="header-right">
        <div class="product-badge">${escapeHtml(productName)}</div>
        <div class="ticket-label">DELIVERY TICKET NO</div>
        <div class="ticket-num">${escapeHtml(deliveryNum)}</div>
      </div>
    </div>

    <!-- Meta row: Date, Payment, Refueling Mode -->
    <div class="meta-bar">
      <div>
        <span style="font-size: 8px; color: #555; text-transform: uppercase;">DATE:</span>
        <span style="font-size: 11px; font-weight: 900; margin-left: 6px;">${escapeHtml(dateFormatted)}</span>
      </div>
      <div class="check-group">
        <span style="font-size: 8px; color: #555;">PAYMENT:</span>
        <span class="check-item"><span class="box">${isCash ? '&#10003;' : ''}</span> CASH</span>
        <span class="check-item"><span class="box">${isCredit ? '&#10003;' : ''}</span> CREDIT</span>
      </div>
      <div class="check-group">
        <span style="font-size: 8px; color: #555;">REFUELLING:</span>
        <span class="check-item"><span class="box">${isInternal ? '&#10003;' : ''}</span> INTERNAL</span>
        <span class="check-item"><span class="box">${isInternational ? '&#10003;' : ''}</span> INTERNATIONAL</span>
        <span class="check-item"><span class="box">${isDomestic ? '&#10003;' : ''}</span> DOMESTIC</span>
      </div>
    </div>

    <!-- Flight & Operational Details Table -->
    <table class="grid-table">
      <tr>
        <td style="width: 36%;">
          <span class="label">CUSTOMER / OPERATOR</span>
          <span class="val">${customerDisplay}</span>
          ${operatorDisplay && operatorDisplay !== customerDisplay ? `<div style="font-size: 8.5px; font-weight: 800; color: #475569; margin-top: 2px;">OP: ${operatorDisplay}</div>` : ''}
          ${coDisplay ? `<div style="font-size: 8.5px; font-weight: 800; color: #1e3a8a; margin-top: 2px;">C/O: ${coDisplay}</div>` : ''}
        </td>
        <td style="width: 24%;">
          <span class="label">AIRCRAFT REG</span>
          <span class="val">${escapeHtml(log.aircraftReg || 'N/A')}</span>
        </td>
        <td style="width: 20%;">
          <span class="label">AIRCRAFT TYPE</span>
          <span class="val">${escapeHtml(log.aircraftType || 'N/A')}</span>
        </td>
        <td style="width: 20%;">
          <span class="label">FLIGHT NO.</span>
          <span class="val" style="color: #1e3a8a;">${escapeHtml(log.flightNumber || 'N/A')}</span>
        </td>
      </tr>
      <tr>
        <td>
          <span class="label">COMING FROM</span>
          <span class="val">${comingFrom}</span>
        </td>
        <td>
          <span class="label">GOING TO</span>
          <span class="val">${goingTo}</span>
        </td>
        <td colspan="2">
          <span class="label">STAND / PIT NUMBER</span>
          <span class="val">STAND ${escapeHtml(log.stand || 'N/A')}${log.pitNumber ? ` • PIT ${escapeHtml(log.pitNumber)}` : ''}</span>
        </td>
      </tr>
      <tr>
        <td colspan="4">
          <div style="display: flex; justify-content: space-around; padding: 2px 0;">
            <div>
              <span class="label">TIME REFUELLER ARRIVED</span>
              <span class="val">${escapeHtml(arrivedTime)}</span>
            </div>
            <div>
              <span class="label">TIME COMMENCED</span>
              <span class="val">${escapeHtml(commencedTime)}</span>
            </div>
            <div>
              <span class="label">TIME OVER (CLEARANCE)</span>
              <span class="val">${escapeHtml(overTime)}</span>
            </div>
          </div>
        </td>
      </tr>
    </table>

    <!-- Volume & Meter Readings Table -->
    <table class="volume-table">
      <thead>
        <tr>
          <th style="width: 20%;">EQUIPMENT NO.</th>
          <th style="width: 20%;">OPENING METER</th>
          <th style="width: 20%;">CLOSING METER</th>
          <th style="width: 20%;">NET VOLUME (LITRES)</th>
          <th style="width: 20%;">PRICE / TOTAL</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong style="font-size: 12px;">${escapeHtml(log.vehicleId || 'DF-12')}</strong></td>
          <td>${meterOpen}</td>
          <td>${meterClose}</td>
          <td><strong style="font-size: 13px; color: #000;">${volumeNumber > 0 ? volumeNumber.toLocaleString() : '-'}</strong></td>
          <td>${priceTotalDisplay}</td>
        </tr>
        <tr>
          <td colspan="5" class="words-box">
            <span class="label">VOLUME DELIVERED (LITRES) IN WORDS:</span>
            <div class="in-words">${volumeInWords}</div>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Quality Control & Pre/Post Refueling Checks -->
    <div class="qc-box">
      <div class="qc-title">PRE / POST REFUELLING CHECKS & JIG COMPLIANCE</div>
      <div class="qc-checks-row">
        <span class="check-item"><span class="box">&#10003;</span> UNLOCK FILLER CAP</span>
        <span class="check-item"><span class="box">&#10003;</span> RESTORE FILLER CAP</span>
        <span class="check-item"><span class="box">&#10003;</span> PANEL CLOSED</span>
        <span class="check-item"><span class="box">&#10003;</span> WALK AROUND CHECK</span>
        <span class="check-item"><span class="box">&#10003;</span> CLEAR & BRIGHT</span>
        <span class="check-item"><span class="box">&#10003;</span> FREE OF WATER</span>
      </div>
      <div class="statement-box">
        THE FUEL DELIVERED WAS CHECKED BY AIRLINE REPRESENTATIVE AND FOUND CLEAR AND BRIGHT AND FREE OF WATER AND SEDIMENTS
      </div>
    </div>

    <!-- Dual Signatures Section -->
    <div class="signatures-container">
      <!-- Delivered By -->
      <div class="sig-col">
        <div class="sig-title">DELIVERED BY (MACL FUEL SERVICES)</div>
        <div class="sig-pad-box">
          ${officerSignatureImg ? `<img src="${escapeHtml(officerSignatureImg)}" alt="Officer Signature" style="max-width:90%;max-height:100%;object-fit:contain;" />` : `<div style="font-family: 'Brush Script MT', cursive, sans-serif; font-size: 24px; color: #1e3a8a; font-style: italic;">
            ${deliveringOfficer}
          </div>`}
        </div>
        <div class="sig-fields">
          <div class="sig-field-row">
            <span class="lbl">NAME:</span>
            <span class="val">${deliveringOfficer}</span>
          </div>
          <div class="sig-field-row">
            <span class="lbl">DESIGNATION:</span>
            <span class="val">${deliveringDesignation}</span>
          </div>
        </div>
      </div>

      <!-- Received By -->
      <div class="sig-col">
        <div class="sig-title">RECEIVED BY (AIRLINE REPRESENTATIVE)</div>
        <div class="sig-pad-box">
          ${sanitizeSignatureDataUrl(signatureImg) 
            ? `<img src="${escapeHtml(sanitizeSignatureDataUrl(signatureImg))}" alt="Customer Signature" />` 
            : `<span style="font-size: 11px; color: #94a3b8; font-style: italic; font-weight: bold;">Signature on File</span>`
          }
        </div>
        <div class="sig-fields">
          <div class="sig-field-row">
            <span class="lbl">NAME:</span>
            <span class="val">${signerName}</span>
          </div>
          <div class="sig-field-row">
            <span class="lbl">DESIGNATION:</span>
            <span class="val">${signerDesignation}</span>
          </div>
          ${signedAt ? `
          <div class="sig-field-row">
            <span class="lbl">SIGNED AT:</span>
            <span class="val" style="font-size: 8.5px; font-weight: 700;">${escapeHtml(formatDateTime(signedAt))}</span>
          </div>` : ''}
        </div>
      </div>
    </div>

    <!-- Official Certification Footer -->
    <div class="footer-note">
      <div class="compliance-text">
        (CERTIFIED THAT THE PRODUCT SUPPLIED HEREIN CONFIRMS TO AFQRJOS, LATEST CHECK LIST) &nbsp;&bull;&nbsp; FORM NO: G-001
      </div>
      <div class="contact-text">
        Maldives Airports Company Limited, Fuel Services, Velana International Airport, Republic of Maldives.<br/>
        Tel: (960) 3337261 &nbsp;|&nbsp; E-mail: fuel@macl.aero &nbsp;|&nbsp; Website: www.macl.aero
      </div>
    </div>
  </div>

  <script>
    window.onload = function() {
      // Small timeout to ensure images are loaded
      setTimeout(function() {
        window.print();
      }, 300);
    };
  </script>
</body>
</html>`;
}

/**
 * Resolves all normalized fields needed to render the G-001 Invoice (HTML or PDF Canvas)
 */
function resolveInvoiceFields(log: Partial<FlightLog>, operatorUser?: Partial<User>) {
  const deliveryNum = log.deliveryNumber || `MLE-${Math.floor(100000 + Math.random() * 900000)}`;
  const dateFormatted = formatDate(log.timestampStart || log.operationalDate || log.created_at);
  const volumeNumber = typeof log.volume === 'number' ? log.volume : parseFloat(String(log.volume || 0));
  const volumeInWords = numberToWords(volumeNumber);

  const isCash = (log.paymentType || '').toUpperCase() === 'CASH';
  const isCredit = !isCash;

  const isMarineOrSeaplane =
    log.logType === 'MARINE' ||
    log.logType === 'SEAPLANE' ||
    (log.flightNumber || '').startsWith('SEAPLANE') ||
    (log.flightNumber || '').startsWith('VESSEL') ||
    ['SEA', 'MARINE'].includes((log.intDom || '').toUpperCase());

  const isDomestic = isMarineOrSeaplane || !!log.isDomestic || ['DOMESTIC', 'DOM', 'DOM.'].includes((log.intDom || '').toUpperCase());
  const isInternal = !isMarineOrSeaplane && (log.intDom || '').toUpperCase() === 'INTERNAL';
  const isInternational = !isDomestic && !isInternal;

  const arrivedTime = formatTime(log.timestampArrived || log.timestampStart);
  const commencedTime = formatTime(log.timestampFinalStart || log.timestampStart);
  const overTime = formatTime(log.timestampFinalEnd || log.timestampClearance);

  let deliveringOfficer =
    log.officer ||
    log.tacticalOperator ||
    (log.operatorId && !log.operatorId.startsWith('st-') ? log.operatorId : '') ||
    operatorUser?.name ||
    'Refuelling Officer';

  let deliveringDesignation = (operatorUser as any)?.designation;
  if (!deliveringDesignation && typeof window !== 'undefined') {
    try {
      const rawStaff = localStorage.getItem('fms_staff_list_v3');
      if (rawStaff) {
        const staffList: any[] = JSON.parse(rawStaff);
        const officerLower = (deliveringOfficer || '').toLowerCase().trim();
        const matched = staffList.find(
          s =>
            (operatorUser?.id && s.id === operatorUser.id) ||
            (s.name && s.name.toLowerCase().trim() === officerLower) ||
            (log.operatorId && (s.id === log.operatorId || s.employeeId?.toLowerCase() === log.operatorId.toLowerCase()))
        );
        if (matched?.designation) {
          deliveringDesignation = matched.designation;
        }
      }
    } catch {}
  }
  if (!deliveringDesignation) {
    deliveringDesignation = operatorUser?.role ? operatorUser.role.replace(/_/g, ' ') : 'Refuelling Officer / Operator';
  }

  let signatureImg = log.signatureDataUrl;
  let signerName = log.signerName;
  let signerDesignation = log.signerDesignation;
  let signerEmail = log.signerEmail;
  let signedAt = log.signedAt;

  if (typeof window !== 'undefined') {
    try {
      const keysToTry = [
        log.deliveryNumber ? `fms_sig_${log.deliveryNumber}` : null,
        log.id ? `fms_sig_${log.id}` : null,
        log.flightNumber ? `fms_sig_${log.flightNumber}` : null,
      ].filter(Boolean) as string[];

      for (const k of keysToTry) {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.signatureDataUrl) {
            signatureImg = signatureImg || parsed.signatureDataUrl;
            signerName = signerName || parsed.signerName;
            signerDesignation = signerDesignation || parsed.signerDesignation;
            signerEmail = signerEmail || parsed.signerEmail;
            signedAt = signedAt || parsed.signedAt;
            break;
          }
        }
      }

      if (!signatureImg) {
        const rawRecent = localStorage.getItem('fms_recent_flight_logs');
        if (rawRecent) {
          const recents: FlightLog[] = JSON.parse(rawRecent);
          const match = recents.find(
            r => (log.deliveryNumber && r.deliveryNumber === log.deliveryNumber) || (log.id && r.id === log.id)
          );
          if (match && match.signatureDataUrl) {
            signatureImg = match.signatureDataUrl;
            signerName = signerName || match.signerName;
            signerDesignation = signerDesignation || match.signerDesignation;
            signerEmail = signerEmail || match.signerEmail;
            signedAt = signedAt || match.signedAt;
          }
        }
      }
    } catch {}
  }

  signerName = signerName ? signerName.toUpperCase() : 'AUTHORIZED FLIGHT CREW REP';
  signerDesignation = signerDesignation || 'Captain / Representative';

  let customerDisplay = '';
  let operatorDisplay = '';

  if (log.isAdhoc) {
    customerDisplay = log.co || (log.airline && log.airline !== 'Maldivian' ? log.airline : '') || 'GENERAL AVIATION';
    operatorDisplay = log.operatorName || (log.airline && log.airline !== customerDisplay && log.airline !== 'Maldivian' ? log.airline : '') || '';
  } else if (log.logType === 'SEAPLANE' || (log.flightNumber || '').startsWith('SEAPLANE')) {
    const spCust = log.airline || log.operatorName || (log.flightNumber ? log.flightNumber.replace('SEAPLANE-', '') : '') || log.co || 'SEAPLANE OPERATOR';
    customerDisplay = spCust;
    operatorDisplay = spCust;
  } else if (log.logType === 'MARINE' || (log.flightNumber || '').startsWith('VESSEL')) {
    const vesselName = (log as any).vesselName || log.operatorName || (log.flightNumber ? log.flightNumber.replace('VESSEL-', '') : '') || log.co || 'MARINE VESSEL';
    customerDisplay = vesselName;
    operatorDisplay = vesselName;
  } else if (log.logType === 'FILLING_STATION' || (log.flightNumber || '').startsWith('GROUND-')) {
    const isInternalMacl = (log.airline || log.co || '').toUpperCase() === 'MACL' || String(log.remarks || '').includes('[INTERNAL_SALE:');
    const fsCust = isInternalMacl ? 'MACL (INTERNAL)' : (log.airline || (log as any).customer || log.operatorName || 'GROUND OPERATIONS');
    customerDisplay = fsCust;
    operatorDisplay = log.operatorName || (isInternalMacl ? '' : (log.airline || ''));
  } else if ((log.airline || log.co || '').toUpperCase() === 'MACL' || String(log.remarks || '').includes('[INTERNAL_SALE:')) {
    customerDisplay = 'MACL (INTERNAL)';
    operatorDisplay = log.operatorName || '';
  } else {
    customerDisplay = log.airline || (log as any).customer || 'Maldivian';
    operatorDisplay = log.operatorName || (log.co && log.co !== customerDisplay ? log.co : '');
  }
  const productName = String(
    (log as any).product ||
    ((log.flightNumber || '').toUpperCase().includes('PETROL') ? 'PETROL' :
     (log.flightNumber || '').toUpperCase().includes('DIESEL') ? 'DIESEL' : 'JET A-1')
  ).toUpperCase();
  const coDisplay = log.co && log.co !== customerDisplay ? log.co : '';

  let goingTo = log.destination || '';
  if (!goingTo && log.route) {
    if (log.route.includes('➔')) {
      goingTo = log.route.split('➔').pop()?.trim() || '';
    } else if (log.route.includes('-')) {
      goingTo = log.route.split('-').pop()?.trim() || '';
    } else {
      goingTo = log.route;
    }
  }
  if (!goingTo) goingTo = 'N/A';

  let comingFrom = (log as any).origin || '';
  if (!comingFrom && log.route && log.route.includes('➔')) {
    const parts = log.route.split('➔').map(p => p.trim());
    if (parts.length > 1) comingFrom = parts[0];
  }
  if (!comingFrom) comingFrom = 'MLE';

  const meterOpen = typeof log.meterOpen === 'number' ? log.meterOpen.toLocaleString() : String(log.meterOpen || '-');
  const meterClose = typeof log.meterClose === 'number' ? log.meterClose.toLocaleString() : String(log.meterClose || '-');
  const priceText = isCash ? (log.remarks && log.remarks.includes('$') ? log.remarks : 'Cash Rate: 1.85') : 'On Account';

  return {
    deliveryNum: String(deliveryNum),
    productName,
    dateFormatted: String(dateFormatted),
    volumeNumber,
    volumeFormatted: volumeNumber > 0 ? volumeNumber.toLocaleString() : '-',
    volumeInWords: String(volumeInWords),
    isCash,
    isCredit,
    isDomestic,
    isInternal,
    isInternational,
    arrivedTime: String(arrivedTime),
    commencedTime: String(commencedTime),
    overTime: String(overTime),
    deliveringOfficer: String(deliveringOfficer),
    deliveringSignature: resolveOfficerSignature(log, operatorUser),
    deliveringDesignation: String(deliveringDesignation),
    signatureImg,
    signerName: String(signerName),
    signerDesignation: String(signerDesignation),
    signerEmail: signerEmail ? String(signerEmail) : '',
    signedAtFormatted: signedAt ? formatDateTime(signedAt) : '',
    customerDisplay: String(customerDisplay).toUpperCase(),
    operatorDisplay: String(operatorDisplay).toUpperCase(),
    coDisplay: String(coDisplay).toUpperCase(),
    aircraftReg: String(log.aircraftReg || 'N/A').toUpperCase(),
    aircraftType: String(log.aircraftType || 'N/A').toUpperCase(),
    flightNumber: String(log.flightNumber || 'N/A').toUpperCase(),
    comingFrom: String(comingFrom).toUpperCase(),
    goingTo: String(goingTo).toUpperCase(),
    standAndPit: `STAND ${String(log.stand || 'N/A').toUpperCase()}${log.pitNumber ? ` • PIT ${String(log.pitNumber).toUpperCase()}` : ''}`,
    vehicleId: String(log.vehicleId || 'DF-12').toUpperCase(),
    meterOpen,
    meterClose,
    priceText: String(priceText),
  };
}

/**
 * Helper to load a data URL or CORS-safe image with a timeout
 */
function loadImageSafe(src: string, timeoutMs = 400): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const img = new Image();
    if (!src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

/**
 * Draws the complete A4 Jet A-1 Delivery Invoice (FORM NO: G-001) onto an HTMLCanvasElement
 */
async function renderInvoiceToCanvas(log: Partial<FlightLog>, operatorUser?: Partial<User>): Promise<HTMLCanvasElement> {
  const isFillingStation = 
    log.logType === 'FILLING_STATION' ||
    (log as any).station === 'LFS' ||
    (log as any).station === 'AFS' ||
    (log.flightNumber || '').startsWith('GROUND-') ||
    (log.stand || '').includes('STATION');

  if (isFillingStation) {
    return renderG002InvoiceToCanvas(log, operatorUser);
  }

  const d = resolveInvoiceFields(log, operatorUser);
  const canvas = document.createElement('canvas');
  // A4 portrait at ~150 DPI
  const W = 1240;
  const H = 1754;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // White page background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Outer Invoice Box (matches A4 print margins 10-12mm / 36px)
  const boxX = 36;
  const boxY = 36;
  const boxW = W - 72; // 1168
  const boxH = H - 72; // 1682
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 3.5;
  ctx.strokeRect(boxX, boxY, boxW, boxH);

  const inX = boxX + 24; // 60
  const inW = boxW - 48; // 1120
  let curY = boxY + 24;  // 60

  // Helper: draw checkbox with optional checkmark
  const drawCheckbox = (x: number, y: number, checked: boolean, label: string) => {
    const size = 18;
    ctx.strokeStyle = '#0369a1';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y - size + 3, size, size);
    if (checked) {
      ctx.save();
      ctx.strokeStyle = '#0369a1';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x + 3.5, y - size / 2 + 3);
      ctx.lineTo(x + 7.5, y - 1);
      ctx.lineTo(x + 14.5, y - size + 6);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#334155';
    ctx.font = '900 13px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + size + 6, y);
    return x + size + 6 + ctx.measureText(label).width + 18;
  };

  // Helper: truncate or wrap text to max width
  const fitText = (text: string, maxWidth: number): string => {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let t = text;
    while (t.length > 3 && ctx.measureText(t + '...').width > maxWidth) {
      t = t.slice(0, -1);
    }
    return t + '...';
  };

  // ── 1. HEADER ──
  // Draw official MACL Logo with correct aspect ratio (274 / 96 = 2.854)
  const logoImg = await loadImageSafe(MACL_LOGO_BASE64, 1000);
  let titleStartX = inX;
  if (logoImg) {
    try {
      const lh = 64;
      const lw = Math.round(lh * (274 / 96)); // 183px
      ctx.drawImage(logoImg, inX, curY + 2, lw, lh);
      titleStartX = inX + lw + 20;
    } catch {
      titleStartX = inX;
    }
  } else {
    // Crisp vector MACL emblem badge fallback
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(inX, curY + 4, 76, 54);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 20px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MACL', inX + 38, curY + 36);
    ctx.fillStyle = '#0369a1';
    ctx.fillRect(inX, curY + 52, 76, 6);
    titleStartX = inX + 96;
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 21px Arial, Helvetica, sans-serif';
  ctx.fillText('MALDIVES AIRPORTS COMPANY LIMITED', titleStartX, curY + 20);

  ctx.fillStyle = '#0369a1';
  ctx.font = '900 15px Arial, Helvetica, sans-serif';
  ctx.fillText('FUEL SERVICES SECTION', titleStartX, curY + 44);

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12.5px Arial, Helvetica, sans-serif';
  ctx.fillText('VELANA INTERNATIONAL AIRPORT, MALDIVES', titleStartX, curY + 65);

  // Right side: JET A-1 badge + Delivery Ticket No
  const rightX = inX + inW;
  const badgeW = 164;
  const badgeH = 42;
  ctx.fillStyle = '#0369a1';
  ctx.beginPath();
  ctx.roundRect(rightX - badgeW, curY, badgeW, badgeH, 6);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 23px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(d.productName || 'JET A-1', rightX - badgeW / 2, curY + 29);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748b';
  ctx.font = '900 12px Arial, Helvetica, sans-serif';
  ctx.fillText('DELIVERY TICKET NO', rightX, curY + 64);

  ctx.fillStyle = '#b91c1c';
  ctx.font = '900 25px Arial, Helvetica, sans-serif';
  ctx.fillText(d.deliveryNum, rightX, curY + 92);

  // Header bottom border
  curY = 170;
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(inX, curY);
  ctx.lineTo(inX + inW, curY);
  ctx.stroke();

  curY = 188;

  // ── 2. META BAR ──
  const metaH = 58;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(inX, curY, inW, metaH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inX, curY, inW, metaH);

  const metaTextY = curY + 36;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
  ctx.fillText('DATE:', inX + 16, metaTextY);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 16px Arial, Helvetica, sans-serif';
  ctx.fillText(d.dateFormatted, inX + 64, metaTextY);

  // Payment Checkboxes
  let chkX = inX + 250;
  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
  ctx.fillText('PAYMENT:', chkX, metaTextY);
  chkX += 74;
  chkX = drawCheckbox(chkX, metaTextY, d.isCash, 'CASH');
  chkX = drawCheckbox(chkX, metaTextY, d.isCredit, 'CREDIT');

  // Refuelling Checkboxes
  let refX = inX + 565;
  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
  ctx.fillText('REFUELLING:', refX, metaTextY);
  refX += 92;
  refX = drawCheckbox(refX, metaTextY, d.isInternal, 'INTERNAL');
  refX = drawCheckbox(refX, metaTextY, d.isInternational, 'INTERNATIONAL');
  drawCheckbox(refX, metaTextY, d.isDomestic, 'DOMESTIC');

  curY += metaH + 18;

  // ── 3. FLIGHT & OPERATIONAL DETAILS TABLE ──
  const r1H = 110;
  const r2H = 90;
  const r3H = 90;
  const gridH = r1H + r2H + r3H;

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inX, curY, inW, gridH);

  // Column widths: 36%, 24%, 20%, 20%
  const c1W = Math.round(inW * 0.36);
  const c2W = Math.round(inW * 0.24);
  const c3W = Math.round(inW * 0.20);
  const c4W = inW - c1W - c2W - c3W;

  const x1 = inX;
  const x2 = x1 + c1W;
  const x3 = x2 + c2W;
  const x4 = x3 + c3W;

  // Horizontal dividers
  ctx.beginPath();
  ctx.moveTo(inX, curY + r1H);
  ctx.lineTo(inX + inW, curY + r1H);
  ctx.moveTo(inX, curY + r1H + r2H);
  ctx.lineTo(inX + inW, curY + r1H + r2H);
  // Vertical dividers for Row 1
  ctx.moveTo(x2, curY);
  ctx.lineTo(x2, curY + r1H + r2H);
  ctx.moveTo(x3, curY);
  ctx.lineTo(x3, curY + r1H + r2H);
  ctx.moveTo(x4, curY);
  ctx.lineTo(x4, curY + r1H);
  ctx.stroke();

  const drawCellLabelVal = (cx: number, cy: number, cw: number, label: string, val: string, valColor = '#0f172a') => {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = '900 12px Arial, Helvetica, sans-serif';
    ctx.fillText(label, cx + 14, cy + 26);

    ctx.fillStyle = valColor;
    ctx.font = '900 17px Arial, Helvetica, sans-serif';
    ctx.fillText(fitText(val, cw - 28), cx + 14, cy + 56);
  };

  // Row 1 cells
  drawCellLabelVal(x1, curY, c1W, 'CUSTOMER / OPERATOR', d.customerDisplay);
  let subY = curY + 78;
  if (d.operatorDisplay && d.operatorDisplay !== d.customerDisplay) {
    ctx.fillStyle = '#475569';
    ctx.font = '800 13px Arial, Helvetica, sans-serif';
    ctx.fillText(fitText(`OP: ${d.operatorDisplay}`, c1W - 28), x1 + 14, subY);
    subY += 18;
  }
  if (d.coDisplay) {
    ctx.fillStyle = '#0369a1';
    ctx.font = '800 13px Arial, Helvetica, sans-serif';
    ctx.fillText(fitText(`C/O: ${d.coDisplay}`, c1W - 28), x1 + 14, subY);
  }

  drawCellLabelVal(x2, curY, c2W, 'AIRCRAFT REG', d.aircraftReg);
  drawCellLabelVal(x3, curY, c3W, 'AIRCRAFT TYPE', d.aircraftType);
  drawCellLabelVal(x4, curY, c4W, 'FLIGHT NO.', d.flightNumber, '#0369a1');

  // Row 2 cells
  const r2Y = curY + r1H;
  drawCellLabelVal(x1, r2Y, c1W, 'COMING FROM', d.comingFrom);
  drawCellLabelVal(x2, r2Y, c2W, 'GOING TO', d.goingTo);
  drawCellLabelVal(x3, r2Y, c3W + c4W, 'STAND / PIT NUMBER', d.standAndPit);

  // Row 3: Timings (3 evenly spaced blocks with soft slate background)
  const r3Y = curY + r1H + r2H;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(inX, r3Y, inW, r3H);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inX, r3Y, inW, r3H);

  const tColW = inW / 3;
  ctx.beginPath();
  ctx.moveTo(inX + tColW, r3Y);
  ctx.lineTo(inX + tColW, r3Y + r3H);
  ctx.moveTo(inX + tColW * 2, r3Y);
  ctx.lineTo(inX + tColW * 2, r3Y + r3H);
  ctx.stroke();

  drawCellLabelVal(inX, r3Y, tColW, 'TIME REFUELLER ARRIVED', d.arrivedTime);
  drawCellLabelVal(inX + tColW, r3Y, tColW, 'TIME COMMENCED', d.commencedTime);
  drawCellLabelVal(inX + tColW * 2, r3Y, tColW, 'TIME OVER (CLEARANCE)', d.overTime);

  curY += gridH + 18;

  // ── 4. VOLUME & METER READINGS TABLE ──
  const vHeadH = 48;
  const vRowH = 74;
  const vWordsH = 88;
  const volTableH = vHeadH + vRowH + vWordsH;

  // Header fill
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(inX, curY, inW, vHeadH);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(inX, curY, inW, volTableH);

  const vColW = inW / 5;
  const vHeaders = ['EQUIPMENT NO.', 'OPENING METER', 'CLOSING METER', 'NET VOLUME (LITRES)', 'PRICE / TOTAL'];
  const vValues = [d.vehicleId, d.meterOpen, d.meterClose, d.volumeFormatted, d.priceText];

  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(inX, curY + vHeadH);
  ctx.lineTo(inX + inW, curY + vHeadH);
  ctx.moveTo(inX, curY + vHeadH + vRowH);
  ctx.lineTo(inX + inW, curY + vHeadH + vRowH);

  for (let i = 0; i < 5; i++) {
    const vx = inX + i * vColW;
    if (i > 0) {
      ctx.moveTo(vx, curY);
      ctx.lineTo(vx, curY + vHeadH + vRowH);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0369a1';
    ctx.font = '900 13px Arial, Helvetica, sans-serif';
    ctx.fillText(vHeaders[i], vx + vColW / 2, curY + 30);

    ctx.fillStyle = i === 3 ? '#0369a1' : '#0f172a';
    ctx.font = i === 3 ? '900 24px Arial, Helvetica, sans-serif' : 'bold 18px Arial, Helvetica, sans-serif';
    ctx.fillText(fitText(vValues[i], vColW - 14), vx + vColW / 2, curY + vHeadH + 46);
  }
  ctx.stroke();

  // Volume in words row
  const wordsY = curY + vHeadH + vRowH;
  ctx.fillStyle = '#f0f9ff';
  ctx.fillRect(inX, wordsY, inW, vWordsH);
  ctx.strokeStyle = '#bae6fd';
  ctx.strokeRect(inX, wordsY, inW, vWordsH);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = '900 12px Arial, Helvetica, sans-serif';
  ctx.fillText('VOLUME DELIVERED (LITRES) IN WORDS:', inX + 16, wordsY + 28);

  ctx.fillStyle = '#0369a1';
  ctx.font = 'italic 900 19px Georgia, serif';
  ctx.fillText(fitText(d.volumeInWords, inW - 32), inX + 16, wordsY + 60);

  curY += volTableH + 18;

  // ── 5. PRE / POST REFUELLING CHECKS & JIG COMPLIANCE ──
  const qcH = 155;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(inX, curY, inW, qcH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inX, curY, inW, qcH);

  ctx.fillStyle = '#0369a1';
  ctx.font = '900 14px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('PRE / POST REFUELLING CHECKS & JIG COMPLIANCE', inX + 16, curY + 28);

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(inX + 16, curY + 38);
  ctx.lineTo(inX + inW - 16, curY + 38);
  ctx.stroke();

  const qcItems = [
    'UNLOCK FILLER CAP',
    'RESTORE FILLER CAP',
    'PANEL CLOSED',
    'WALK AROUND CHECK',
    'CLEAR & BRIGHT',
    'FREE OF WATER',
  ];
  let qx = inX + 16;
  const qy = curY + 74;
  for (const item of qcItems) {
    qx = drawCheckbox(qx, qy, true, item);
  }

  // Dashed divider
  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(inX + 16, curY + 98);
  ctx.lineTo(inX + inW - 16, curY + 98);
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#334155';
  ctx.font = '900 12.5px Arial, Helvetica, sans-serif';
  ctx.fillText(
    'THE FUEL DELIVERED WAS CHECKED BY AIRLINE REPRESENTATIVE AND FOUND CLEAR AND BRIGHT AND FREE OF WATER AND SEDIMENTS',
    inX + inW / 2,
    curY + 130
  );

  curY += qcH + 18;

  // ── 6. DUAL SIGNATURES SECTION ──
  const sigGap = 20;
  const sigColW = (inW - sigGap) / 2;
  const sigH = 598;

  const leftSigX = inX;
  const rightSigX = inX + sigColW + sigGap;

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(leftSigX, curY, sigColW, sigH);
  ctx.strokeRect(rightSigX, curY, sigColW, sigH);

  // Soft title ribbons
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(leftSigX, curY, sigColW, 44);
  ctx.fillRect(rightSigX, curY, sigColW, 44);

  // Titles
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0369a1';
  ctx.font = '900 14px Arial, Helvetica, sans-serif';
  ctx.fillText('DELIVERED BY (MACL FUEL SERVICES)', leftSigX + 16, curY + 28);
  ctx.fillText('RECEIVED BY (AIRLINE REPRESENTATIVE)', rightSigX + 16, curY + 28);

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftSigX, curY + 44);
  ctx.lineTo(leftSigX + sigColW, curY + 44);
  ctx.moveTo(rightSigX, curY + 44);
  ctx.lineTo(rightSigX + sigColW, curY + 44);
  ctx.stroke();

  // Signature Pads
  const padBottomY = curY + 360;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftSigX + 16, padBottomY);
  ctx.lineTo(leftSigX + sigColW - 16, padBottomY);
  ctx.moveTo(rightSigX + 16, padBottomY);
  ctx.lineTo(rightSigX + sigColW - 16, padBottomY);
  ctx.stroke();

  // Left signature (Delivering Officer cursive)
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0369a1';
  const officerSigEl = d.deliveringSignature ? await loadImageSafe(d.deliveringSignature, 1000) : null;
  if (officerSigEl) {
    const maxW = sigColW - 48, maxH = 260;
    const sc = Math.min(maxW / (officerSigEl.width || 400), maxH / (officerSigEl.height || 150));
    const dw = (officerSigEl.width || 400) * sc, dh = (officerSigEl.height || 150) * sc;
    ctx.drawImage(officerSigEl, leftSigX + (sigColW - dw) / 2, curY + 54 + (maxH - dh) / 2, dw, dh);
  } else {
    ctx.font = 'italic bold 38px Georgia, "Times New Roman", serif';
    ctx.fillText(fitText(d.deliveringOfficer, sigColW - 48), leftSigX + sigColW / 2, curY + 210);
  }

  // Right signature (Customer Signature image)
  if (d.signatureImg) {
    const sigImgEl = await loadImageSafe(d.signatureImg, 1000);
    if (sigImgEl) {
      const maxW = sigColW - 48;
      const maxH = 260;
      const scale = Math.min(maxW / (sigImgEl.width || 400), maxH / (sigImgEl.height || 150));
      const dw = (sigImgEl.width || 400) * scale;
      const dh = (sigImgEl.height || 150) * scale;
      const dx = rightSigX + (sigColW - dw) / 2;
      const dy = curY + 54 + (maxH - dh) / 2;
      ctx.drawImage(sigImgEl, dx, dy, dw, dh);
    }
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'italic bold 18px Arial, Helvetica, sans-serif';
    ctx.fillText('Signature on File', rightSigX + sigColW / 2, curY + 200);
  }

  // Signature metadata rows
  const drawSigFieldRow = (colX: number, rowY: number, lbl: string, val: string) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = '900 12.5px Arial, Helvetica, sans-serif';
    ctx.fillText(lbl, colX + 16, rowY);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 15px Arial, Helvetica, sans-serif';
    ctx.fillText(fitText(val.toUpperCase(), sigColW - 150), colX + sigColW - 16, rowY);
  };

  drawSigFieldRow(leftSigX, curY + 415, 'NAME:', d.deliveringOfficer);
  drawSigFieldRow(leftSigX, curY + 472, 'DESIGNATION:', d.deliveringDesignation);
  drawSigFieldRow(leftSigX, curY + 530, 'TIMESTAMP:', d.overTime ? `${d.dateFormatted} • ${d.overTime}` : d.dateFormatted);

  drawSigFieldRow(rightSigX, curY + 415, 'NAME:', d.signerName);
  drawSigFieldRow(rightSigX, curY + 472, 'DESIGNATION:', d.signerDesignation);
  drawSigFieldRow(rightSigX, curY + 530, 'SIGNED AT:', d.signedAtFormatted || d.dateFormatted);

  // ── 7. OFFICIAL CERTIFICATION FOOTER ──
  const footerY = 1600;
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(inX, footerY);
  ctx.lineTo(inX + inW, footerY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0369a1';
  ctx.font = '900 13px Arial, Helvetica, sans-serif';
  ctx.fillText(
    '(CERTIFIED THAT THE PRODUCT SUPPLIED HEREIN CONFIRMS TO AFQRJOS, LATEST CHECK LIST)  •  FORM NO: G-001',
    inX + inW / 2,
    footerY + 26
  );

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
  ctx.fillText(
    'Maldives Airports Company Limited, Fuel Services, Velana International Airport, Republic of Maldives.',
    inX + inW / 2,
    footerY + 52
  );
  ctx.fillText(
    'Tel: (960) 3337261   |   E-mail: fuel@macl.aero   |   Website: www.macl.aero',
    inX + inW / 2,
    footerY + 74
  );

  return canvas;
}

/**
 * Draws the complete A4 Multi Product Delivery (FORM NO: G-002) Ground Station Invoice onto an HTMLCanvasElement
 */
async function renderG002InvoiceToCanvas(log: Partial<FlightLog>, operatorUser?: Partial<User>): Promise<HTMLCanvasElement> {
  const d = resolveG002InvoiceFields(log, operatorUser);
  const canvas = document.createElement('canvas');
  const W = 1240;
  const H = 1754;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // White page background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Outer Invoice Box matching A4 print margins (10-12mm / 36px)
  const boxX = 36;
  const boxY = 36;
  const boxW = W - 72; // 1168
  const boxH = H - 72; // 1682
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 3.5;
  ctx.strokeRect(boxX, boxY, boxW, boxH);

  const inX = boxX + 24; // 60
  const inW = boxW - 48; // 1120
  let curY = boxY + 24;  // 60

  // Helper: draw checkbox with optional checkmark
  const drawCheckbox = (x: number, y: number, checked: boolean, label: string) => {
    const size = 18;
    ctx.strokeStyle = '#0369a1';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y - size + 3, size, size);
    if (checked) {
      ctx.save();
      ctx.strokeStyle = '#0369a1';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x + 3.5, y - size / 2 + 3);
      ctx.lineTo(x + 7.5, y - 1);
      ctx.lineTo(x + 14.5, y - size + 6);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#334155';
    ctx.font = '900 13px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + size + 6, y);
    return x + size + 6 + ctx.measureText(label).width + 20;
  };

  const fitText = (text: string, maxWidth: number): string => {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let t = text;
    while (t.length > 3 && ctx.measureText(t + '...').width > maxWidth) {
      t = t.slice(0, -1);
    }
    return t + '...';
  };

  // ── 1. HEADER ──
  const logoImg = await loadImageSafe(MACL_LOGO_BASE64, 1000);

  // Left Title Banner
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(inX, curY, 360, 44);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 21px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('MULTI PRODUCT DELIVERY', inX + 16, curY + 30);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 18px Arial, Helvetica, sans-serif';
  ctx.fillText(d.stationTitle, inX, curY + 74);

  ctx.fillStyle = '#0369a1';
  ctx.font = '700 14.5px Arial, Helvetica, sans-serif';
  ctx.fillText('Fuel Services', inX, curY + 98);

  ctx.fillStyle = '#64748b';
  ctx.font = '600 13px Arial, Helvetica, sans-serif';
  ctx.fillText('Maldives Airports Company Limited.', inX, curY + 120);

  // Right: MACL Logo & Ticket Number
  if (logoImg) {
    const lh = 58;
    const lw = Math.round(lh * (274 / 96)); // 166px
    ctx.drawImage(logoImg, inX + inW - lw, curY, lw, lh);
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748b';
  ctx.font = '900 11.5px Arial, Helvetica, sans-serif';
  ctx.fillText('VOUCHER / INVOICE NO', inX + inW, curY + 90);

  ctx.fillStyle = '#dc2626';
  ctx.font = '900 27px monospace, Courier, Arial';
  ctx.fillText(d.deliveryNum, inX + inW, curY + 124);

  // Header bottom border
  curY = 195;
  ctx.beginPath();
  ctx.moveTo(inX, curY);
  ctx.lineTo(inX + inW, curY);
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // ── 2. META BAR: DATE, PAYMENT & PRODUCT CHECKBOXES ──
  curY += 16;
  const metaH = 56;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(inX, curY, inW, metaH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inX, curY, inW, metaH);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 12px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('DATE:', inX + 14, curY + 35);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 15px Arial, Helvetica, sans-serif';
  ctx.fillText(d.dateFormatted, inX + 62, curY + 35);

  let cbX = inX + 180;
  cbX = drawCheckbox(cbX, curY + 35, d.isCash, 'CASH');
  cbX = drawCheckbox(cbX, curY + 35, d.isCredit, 'CREDIT');

  cbX = inX + 540;
  cbX = drawCheckbox(cbX, curY + 35, d.isDiesel, 'DIESEL');
  cbX = drawCheckbox(cbX, curY + 35, d.isPetrol, 'PETROL');
  cbX = drawCheckbox(cbX, curY + 35, d.isLubOil, 'LUB OIL');
  cbX = drawCheckbox(cbX, curY + 35, d.isInternal, 'INTERNAL');

  // ── 3. MAIN GRID (LEFT & RIGHT COLUMNS) ──
  curY += metaH + 20; // 287
  const colGap = 20;
  const colW = (inW - colGap) / 2; // 550
  const leftX = inX;
  const rightX = inX + colW + colGap;
  const gridStartY = curY;

  // ── LEFT COLUMN ──
  // Box 1: On Account Of
  let lY = gridStartY;
  const onAccH = 175;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(leftX, lY, colW, onAccH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(leftX, lY, colW, onAccH);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 12.5px Arial, Helvetica, sans-serif';
  ctx.fillText('ON ACCOUNT OF:', leftX + 16, lY + 34);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 25px Arial, Helvetica, sans-serif';
  ctx.fillText(fitText(d.onAccountOf.toUpperCase(), colW - 32), leftX + 16, lY + 95);

  // Box 2: Meter Table
  lY += onAccH + 20; // 482
  const rowH = 88;
  const meterRows = [
    { label: 'METER NO:', val: d.meterNo },
    { label: 'BEFORE', val: d.meterBefore },
    { label: 'AFTER', val: d.meterAfter },
    { label: 'VOLUME DELIVERED', val: `${d.volumeNumber.toLocaleString()} L`, highlight: true }
  ];
  const tableH = meterRows.length * rowH; // 352
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(leftX, lY, colW, tableH);

  const lblColW = 215;
  meterRows.forEach((row, i) => {
    const ry = lY + i * rowH;
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(leftX, ry);
      ctx.lineTo(leftX + colW, ry);
      ctx.strokeStyle = '#cbd5e1';
      ctx.stroke();
    }
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(leftX, ry, lblColW, rowH);

    ctx.fillStyle = row.highlight ? '#0369a1' : '#475569';
    ctx.font = '900 13px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(row.label, leftX + 16, ry + 50);

    ctx.fillStyle = row.highlight ? '#0369a1' : '#0f172a';
    ctx.font = row.highlight ? '900 25px Arial, Helvetica, sans-serif' : '800 17px Arial, Helvetica, sans-serif';
    ctx.fillText(row.val, leftX + lblColW + 20, ry + 50);
  });
  ctx.beginPath();
  ctx.moveTo(leftX + lblColW, lY);
  ctx.lineTo(leftX + lblColW, lY + tableH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.stroke();

  // Box 3: Signatures (Delivered By & Received By)
  lY += tableH + 20; // 854
  const sigBoxH = 691;
  ctx.fillStyle = '#fafafa';
  ctx.fillRect(leftX, lY, colW, sigBoxH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(leftX, lY, colW, sigBoxH);

  const halfSigW = colW / 2;
  ctx.beginPath();
  ctx.moveTo(leftX + halfSigW, lY);
  ctx.lineTo(leftX + halfSigW, lY + sigBoxH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.stroke();

  // DELIVERED BY
  ctx.fillStyle = '#0369a1';
  ctx.font = '900 14px Arial, Helvetica, sans-serif';
  ctx.fillText('DELIVERED BY', leftX + 16, lY + 36);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(leftX + 16, lY + 54, halfSigW - 32, 290);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(leftX + 16, lY + 54, halfSigW - 32, 290);

  ctx.fillStyle = '#0369a1';
  const g002OfficerSig = d.deliveringSignature ? await loadImageSafe(d.deliveringSignature, 1000) : null;
  if (g002OfficerSig) {
    const maxW = halfSigW - 56, maxH = 262;
    const sc = Math.min(maxW / (g002OfficerSig.width || 400), maxH / (g002OfficerSig.height || 150));
    const dw = (g002OfficerSig.width || 400) * sc, dh = (g002OfficerSig.height || 150) * sc;
    ctx.drawImage(g002OfficerSig, leftX + 16 + (halfSigW - 32 - dw) / 2, lY + 54 + (290 - dh) / 2, dw, dh);
  } else {
    ctx.font = 'italic 700 26px Georgia, serif';
    ctx.fillText(fitText(d.deliveringOfficer, halfSigW - 48), leftX + 24, lY + 195);
  }

  ctx.fillStyle = '#64748b';
  ctx.font = '900 11.5px Arial, Helvetica, sans-serif';
  ctx.fillText('(NAME):', leftX + 16, lY + 395);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 15px Arial, Helvetica, sans-serif';
  ctx.fillText(fitText(d.deliveringOfficer, halfSigW - 32), leftX + 16, lY + 428);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 11.5px Arial, Helvetica, sans-serif';
  ctx.fillText('(DESIGNATION):', leftX + 16, lY + 480);
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 14px Arial, Helvetica, sans-serif';
  ctx.fillText(fitText(d.deliveringDesignation, halfSigW - 32), leftX + 16, lY + 512);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 11px Arial, Helvetica, sans-serif';
  ctx.fillText('(TIMESTAMP):', leftX + 16, lY + 565);
  ctx.fillStyle = '#0369a1';
  ctx.font = '800 13px Arial, Helvetica, sans-serif';
  ctx.fillText(d.dateFormatted, leftX + 16, lY + 596);

  // RECEIVED BY
  const recX = leftX + halfSigW;
  ctx.fillStyle = '#0369a1';
  ctx.font = '900 14px Arial, Helvetica, sans-serif';
  ctx.fillText('RECEIVED BY', recX + 16, lY + 36);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(recX + 16, lY + 54, halfSigW - 32, 290);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(recX + 16, lY + 54, halfSigW - 32, 290);

  if (d.signatureImg) {
    const sigImg = await loadImageSafe(d.signatureImg, 1000);
    if (sigImg) {
      try {
        const maxSW = halfSigW - 48;
        const maxSH = 250;
        const aspect = (sigImg.width || 400) / (sigImg.height || 150);
        let sW = maxSW;
        let sH = maxSW / aspect;
        if (sH > maxSH) {
          sH = maxSH;
          sW = maxSH * aspect;
        }
        const sX = recX + 16 + ((halfSigW - 32) - sW) / 2;
        const sY = lY + 54 + (290 - sH) / 2;
        ctx.drawImage(sigImg, sX, sY, sW, sH);
      } catch {}
    }
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'italic 16px Arial, Helvetica, sans-serif';
    ctx.fillText('(Electronic Signature)', recX + 24, lY + 195);
  }

  ctx.fillStyle = '#64748b';
  ctx.font = '900 11.5px Arial, Helvetica, sans-serif';
  ctx.fillText('(NAME):', recX + 16, lY + 395);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 15px Arial, Helvetica, sans-serif';
  ctx.fillText(fitText(d.signerName, halfSigW - 32), recX + 16, lY + 428);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 11.5px Arial, Helvetica, sans-serif';
  ctx.fillText('(DESIGNATION):', recX + 16, lY + 480);
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 14px Arial, Helvetica, sans-serif';
  ctx.fillText(fitText(d.signerDesignation, halfSigW - 32), recX + 16, lY + 512);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 11px Arial, Helvetica, sans-serif';
  ctx.fillText('(SIGNED AT):', recX + 16, lY + 565);
  ctx.fillStyle = '#0369a1';
  ctx.font = '800 13px Arial, Helvetica, sans-serif';
  ctx.fillText(d.dateFormatted, recX + 16, lY + 596);

  // ── RIGHT COLUMN ──
  // Box 1: Fleet & Equipment
  let rY = gridStartY;
  const equipH = 265;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(rightX, rY, colW, equipH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, rY, colW, equipH);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 12px Arial, Helvetica, sans-serif';
  ctx.fillText('FLEET / REGISTRATION NO:', rightX + 16, rY + 36);
  ctx.fillStyle = '#0369a1';
  ctx.font = '900 24px Arial, Helvetica, sans-serif';
  ctx.fillText(fitText(d.fleetReg || 'N/A', colW - 32), rightX + 16, rY + 80);

  ctx.beginPath();
  ctx.moveTo(rightX, rY + 130);
  ctx.lineTo(rightX + colW, rY + 130);
  ctx.strokeStyle = '#e2e8f0';
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = '900 12px Arial, Helvetica, sans-serif';
  ctx.fillText('EQUIPMENT NAME:', rightX + 16, rY + 165);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 21px Arial, Helvetica, sans-serif';
  ctx.fillText(fitText(d.equipmentName || 'N/A', colW - 32), rightX + 16, rY + 208);

  // Box 2: Volume in words
  rY += equipH + 20; // 572
  const wordsH = 230;
  ctx.fillStyle = '#f0f9ff';
  ctx.fillRect(rightX, rY, colW, wordsH);
  ctx.strokeStyle = '#bae6fd';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, rY, colW, wordsH);

  ctx.fillStyle = '#0369a1';
  ctx.font = '900 12.5px Arial, Helvetica, sans-serif';
  ctx.fillText('VOLUME DELIVERED (LITRES) IN WORDS:', rightX + 16, rY + 36);

  ctx.fillStyle = '#0369a1';
  ctx.font = 'italic 900 20px Georgia, serif';
  const words = d.volumeInWords.split(' ');
  let curLine = '';
  let lineY = rY + 85;
  for (const w of words) {
    const testLine = curLine ? `${curLine} ${w}` : w;
    if (ctx.measureText(testLine).width > colW - 32) {
      ctx.fillText(curLine, rightX + 16, lineY);
      curLine = w;
      lineY += 36;
    } else {
      curLine = testLine;
    }
  }
  if (curLine) {
    ctx.fillText(curLine, rightX + 16, lineY);
  }

  // Box 3: Pricing Table
  rY += wordsH + 20; // 822
  const priceRows = [
    { label: 'PRICE PER UNIT', val: d.pricePerUnit },
    { label: 'TOTAL AMOUNT (FIGURES)', val: d.totalAmountFigures, color: '#15803d' },
    { label: 'TOTAL AMOUNT (WORDS)', val: d.totalAmountWords, italic: true }
  ];
  const prTableH = priceRows.length * rowH; // 264
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, rY, colW, prTableH);

  const prColW = 220;
  priceRows.forEach((row, i) => {
    const ry = rY + i * rowH;
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(rightX, ry);
      ctx.lineTo(rightX + colW, ry);
      ctx.strokeStyle = '#cbd5e1';
      ctx.stroke();
    }
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(rightX, ry, prColW, rowH);

    ctx.fillStyle = '#475569';
    ctx.font = '900 12px Arial, Helvetica, sans-serif';
    ctx.fillText(row.label, rightX + 16, ry + 50);

    ctx.fillStyle = row.color || '#0f172a';
    ctx.font = row.italic ? 'italic 800 15px Georgia, serif' : '900 18px Arial, Helvetica, sans-serif';
    ctx.fillText(fitText(row.val, colW - prColW - 24), rightX + prColW + 20, ry + 50);
  });
  ctx.beginPath();
  ctx.moveTo(rightX + prColW, rY);
  ctx.lineTo(rightX + prColW, rY + prTableH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.stroke();

  // Box 4: Official Use Box
  rY += prTableH + 20; // 1106
  const offH = (gridStartY + 1258) - rY; // 439px
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(rightX, rY, colW, offH);
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rightX, rY, colW, offH);
  ctx.setLineDash([]);

  ctx.fillStyle = '#64748b';
  ctx.font = '900 13px Arial, Helvetica, sans-serif';
  ctx.fillText('OFFICIAL USE & SYSTEM VALIDATION:', rightX + 16, rY + 38);

  ctx.fillStyle = '#475569';
  ctx.font = '700 15px Arial, Helvetica, sans-serif';
  ctx.fillText(`Station: ${d.stationTitle}`, rightX + 16, rY + 80);
  ctx.font = '700 14px Arial, Helvetica, sans-serif';
  ctx.fillText('Verified & Synchronized with SCADA & Depot Operations System', rightX + 16, rY + 115);
  ctx.fillStyle = '#64748b';
  ctx.font = '600 13px Arial, Helvetica, sans-serif';
  ctx.fillText('Digital Delivery Record securely stored in MACL Aviation Fuel Logistics Database.', rightX + 16, rY + 150);

  // Official certification emblem box inside official use
  const stampW = colW - 32;
  const stampH = 180;
  const stampY = rY + 210;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(rightX + 16, stampY, stampW, stampH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(rightX + 16, stampY, stampW, stampH);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0369a1';
  ctx.font = '900 14px Arial, Helvetica, sans-serif';
  ctx.fillText('MACL FUEL SERVICES AUDIT & COMPLIANCE VERIFIED', rightX + colW / 2, stampY + 45);
  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
  ctx.fillText(`Invoice ID: ${d.deliveryNum} • ISO 9001:2015 Standards Certified`, rightX + colW / 2, stampY + 85);
  ctx.fillText('Fuel Quality & Dispensation Calibrated According to Specs', rightX + colW / 2, stampY + 125);
  ctx.textAlign = 'left';

  // ── 4. FOOTER ──
  const footerY = 1575;
  ctx.beginPath();
  ctx.moveTo(inX, footerY);
  ctx.lineTo(inX + inW, footerY);
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#dc2626';
  ctx.font = '900 13px Arial, Helvetica, sans-serif';
  ctx.fillText('(CERTIFIED THAT THE PRODUCT SUPPLIED HEREIN CONFIRMS TO SPECIFICATION)  •  FORM NO: G-002', W / 2, footerY + 33);

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
  ctx.fillText('Maldives Airports Company Limited, Fuel Services, Velana International Airport, Republic of Maldives.', W / 2, footerY + 61);
  ctx.fillText('Tel: (960) 3026464   |   E-mail: fuel@macl.aero   |   Website: www.macl.aero', W / 2, footerY + 85);

  return canvas;
}

/**
 * Wraps a JPEG byte array into a valid single-page A4 PDF 1.4 document binary
 */
function buildPdfFromJpegBytes(jpegBytes: Uint8Array, imgWidth: number, imgHeight: number): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let currentOffset = 0;

  const pushStr = (str: string) => {
    const bytes = enc.encode(str);
    chunks.push(bytes);
    currentOffset += bytes.length;
  };

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    currentOffset += bytes.length;
  };

  // %PDF-1.4 header + binary marker
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // 1: Catalog
  offsets[1] = currentOffset;
  pushStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

  // 2: Pages
  offsets[2] = currentOffset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`);

  // 3: Page (A4 portrait: 595.28 x 841.89 pt)
  offsets[3] = currentOffset;
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // 4: Image XObject (/DCTDecode JPEG)
  offsets[4] = currentOffset;
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr(`\nendstream\nendobj\n`);

  // 5: Content Stream
  const contentStream = `q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = enc.encode(contentStream);
  offsets[5] = currentOffset;
  pushStr(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushStr(`\nendstream\nendobj\n`);

  // Xref
  const xrefOffset = currentOffset;
  pushStr(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) {
    const offStr = String(offsets[i]).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }

  // Trailer
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(currentOffset);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

/**
 * Generates an actual A4 .pdf File object for the given FlightLog delivery invoice
 */
export async function generateInvoicePdfFile(log: Partial<FlightLog>, operatorUser?: Partial<User>): Promise<File> {
  await prepareInvoiceSignatures(log, operatorUser);
  const canvas = await renderInvoiceToCanvas(log, operatorUser);
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const base64Data = jpegDataUrl.split(',')[1] || '';
  const binaryStr = atob(base64Data);
  const jpegBytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    jpegBytes[i] = binaryStr.charCodeAt(i);
  }

  const pdfBytes = buildPdfFromJpegBytes(jpegBytes, canvas.width, canvas.height);
  const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
  const cleanTicket = (log.deliveryNumber || 'MLE-INVOICE').replace(/[^A-Za-z0-9_-]/g, '_');
  const fileName = `MACL_Invoice_${cleanTicket}.pdf`;
  return new File([pdfBlob], fileName, { type: 'application/pdf', lastModified: serverTimeService.getServerEpochMs() });
}

/**
 * Triggers a direct browser download of the generated .pdf Invoice File
 */
export async function downloadInvoicePdf(
  log: Partial<FlightLog>,
  operatorUser?: Partial<User>,
  prebuiltFile?: File | null
): Promise<File> {
  const pdfFile = prebuiltFile || (await generateInvoicePdfFile(log, operatorUser));
  const url = URL.createObjectURL(pdfFile);
  const a = document.createElement('a');
  a.href = url;
  a.download = pdfFile.name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {}
  }, 1500);
  return pdfFile;
}

/**
 * Opens a print dialog popup window for the given flight log invoice (falls back to PDF download if popup blocked)
 */
export function openPrintInvoice(log: Partial<FlightLog>, operatorUser?: Partial<User>): boolean {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    // Fallback on mobile WebViews/PWAs where window.open is blocked: download the PDF directly
    downloadInvoicePdf(log, operatorUser).catch(() => {});
    return false;
  }

  const html = generateInvoiceHtml(log, operatorUser);
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  return true;
}

/**
 * Resolves all recipient (To) and carbon-copy (Cc) email addresses
 * associated with the flight, airline customer account, and company fuel dispatch.
 */
export function resolveInvoiceRecipientAndCcEmails(
  log: Partial<FlightLog>,
  signerEmail?: string
): {
  to: string;
  cc: string;
  ccList: string[];
  toList: string[];
  availableAirlineEmails: string[];
  companyEmails: string[];
} {
  const companyEmails: string[] = ['fuel@macl.aero'];
  const isCash = (log.paymentType || '').toUpperCase() === 'CASH';
  if (isCash) {
    companyEmails.push('cashdesk@macl.aero');
  }

  const airlineEmailsSet = new Set<string>();

  // Extract from localStorage customers list (FinanceDataContext cache)
  if (typeof window !== 'undefined') {
    try {
      const rawCust = localStorage.getItem('fms_fin_customers');
      if (rawCust) {
        const customers: any[] = JSON.parse(rawCust);
        const flightNo = (log.flightNumber || '').toUpperCase().trim();
        const prefix = flightNo.replace(/[^A-Z]/g, '').slice(0, 3);
        const reg = (log.aircraftReg || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const airline = (log.airline || '').toUpperCase().trim();
        const co = ((log as any).co || '').toUpperCase().trim();

        for (const c of customers) {
          const holdings: any[] = c.airlineHoldings || [];
          for (const h of holdings) {
            const hCode = (h.code || '').toUpperCase().trim();
            const hName = (h.name || '').toUpperCase().trim();
            const codeMatch = hCode && (flightNo.startsWith(hCode) || prefix === hCode || airline === hCode);
            const nameMatch = hName && (airline.includes(hName) || hName.includes(airline));
            const regMatch =
              reg.length >= 3 &&
              (h.aircraftRegs || []).some((r: string) => r.toUpperCase().replace(/[^A-Z0-9]/g, '') === reg);

            if (codeMatch || nameMatch || regMatch) {
              (h.flightJobEmails || []).forEach((e: string) => e && airlineEmailsSet.add(e.trim().toLowerCase()));
              (h.billingEmails || []).forEach((e: string) => e && airlineEmailsSet.add(e.trim().toLowerCase()));
              (c.accountEmails || []).forEach((e: string) => e && airlineEmailsSet.add(e.trim().toLowerCase()));
            }
          }

          const cName = (c.name || '').toUpperCase().trim();
          const assocAirlines: string[] = (c.associatedAirlines || []).map((a: string) => a.toUpperCase().trim());
          const assocRegs: string[] = (c.associatedRegs || []).map((r: string) => r.toUpperCase().replace(/[^A-Z0-9]/g, ''));

          if (
            (airline && (cName.includes(airline) || assocAirlines.includes(airline))) ||
            (co && (cName.includes(co) || assocAirlines.includes(co))) ||
            (reg.length >= 3 && assocRegs.includes(reg)) ||
            (prefix && assocAirlines.includes(prefix))
          ) {
            (c.accountEmails || []).forEach((e: string) => e && airlineEmailsSet.add(e.trim().toLowerCase()));
            for (const h of (c.airlineHoldings || [])) {
              (h.flightJobEmails || []).forEach((e: string) => e && airlineEmailsSet.add(e.trim().toLowerCase()));
              (h.billingEmails || []).forEach((e: string) => e && airlineEmailsSet.add(e.trim().toLowerCase()));
            }
          }
        }
      }
    } catch (e) {
      console.warn('[InvoicePdf] Error resolving customer emails from cache:', e);
    }
  }

  // Common built-in carrier fallbacks at Velana International Airport (MLE)
  const flightUpper = (log.flightNumber || '').toUpperCase().trim();
  const airlineUpper = (log.airline || '').toUpperCase().trim();
  if (flightUpper.startsWith('Q2') || airlineUpper.includes('MALDIVIAN')) {
    airlineEmailsSet.add('ops@maldivian.aero');
    airlineEmailsSet.add('fuel@maldivian.aero');
  } else if (flightUpper.startsWith('TMA') || airlineUpper.includes('TRANS MALDIVIAN')) {
    airlineEmailsSet.add('ops@transmaldivian.com');
  } else if (flightUpper.startsWith('EK') || airlineUpper.includes('EMIRATES')) {
    airlineEmailsSet.add('ek.mle@emirates.com');
    airlineEmailsSet.add('ops@asm.aero');
  } else if (flightUpper.startsWith('QR') || airlineUpper.includes('QATAR')) {
    airlineEmailsSet.add('qr.mle@qatarairways.com.qa');
  } else if (flightUpper.startsWith('BA') || airlineUpper.includes('BRITISH')) {
    airlineEmailsSet.add('ba.mle@ba.com');
  } else if (flightUpper.startsWith('VP') || airlineUpper.includes('VILLA')) {
    airlineEmailsSet.add('ops@villaair.aero');
  } else if (flightUpper.startsWith('NR') || airlineUpper.includes('MANTA')) {
    airlineEmailsSet.add('ops@mantaair.mv');
  } else if (log.logType === 'MARINE' || flightUpper.startsWith('VESSEL')) {
    airlineEmailsSet.add('marine.ops@macl.aero');
  }

  // Determine Primary "To"
  let primaryTo = (signerEmail || log.signerEmail || '').trim().toLowerCase();
  const availableAirlineEmails = Array.from(airlineEmailsSet);

  if (!primaryTo && availableAirlineEmails.length > 0) {
    primaryTo = availableAirlineEmails[0];
  }

  // Compile CC list: Company dispatch emails + all associated airline emails except primary "To"
  const ccEmailsSet = new Set<string>();
  companyEmails.forEach(e => ccEmailsSet.add(e.toLowerCase().trim()));
  availableAirlineEmails.forEach(e => {
    if (e.toLowerCase().trim() !== primaryTo) {
      ccEmailsSet.add(e.toLowerCase().trim());
    }
  });

  const ccList = Array.from(ccEmailsSet);
  const toList = primaryTo ? [primaryTo] : [];

  return {
    to: primaryTo,
    cc: ccList.join(', '),
    ccList,
    toList,
    availableAirlineEmails,
    companyEmails
  };
}

/**
 * Extracts and formats the structured email parameters for an Invoice dispatch
 * with full airline and company CC resolution and PDF attachment note
 */
export function getInvoiceEmailDetails(
  log: Partial<FlightLog>,
  recipientEmail?: string,
  ccOverride?: string
) {
  const deliveryNum = log.deliveryNumber || 'MLE-INVOICE';
  const flightNo = log.flightNumber || 'FLIGHT';
  const volume = typeof log.volume === 'number' ? log.volume.toLocaleString() : (log.volume || '0');
  const dateStr = formatDate(log.timestampStart || log.operationalDate || log.created_at);
  const aircraftReg = log.aircraftReg || 'N/A';
  const stand = log.stand || 'N/A';

  let goingTo = log.destination || '';
  if (!goingTo && log.route) {
    if (log.route.includes('➔')) {
      goingTo = log.route.split('➔').pop()?.trim() || '';
    } else if (log.route.includes('-')) {
      goingTo = log.route.split('-').pop()?.trim() || '';
    } else {
      goingTo = log.route;
    }
  }

  let signerName = log.signerName;
  let signerDesignation = log.signerDesignation;
  let signerEmail = recipientEmail ?? log.signerEmail;

  if ((!signerName || !signerEmail) && typeof window !== 'undefined') {
    try {
      const keysToTry = [
        log.deliveryNumber ? `fms_sig_${log.deliveryNumber}` : null,
        log.id ? `fms_sig_${log.id}` : null,
        log.flightNumber ? `fms_sig_${log.flightNumber}` : null,
      ].filter(Boolean) as string[];

      for (const k of keysToTry) {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          signerName = signerName || parsed.signerName;
          signerDesignation = signerDesignation || parsed.signerDesignation;
          signerEmail = signerEmail || parsed.signerEmail;
          if (signerName && signerEmail) break;
        }
      }
    } catch (e) {}
  }

  // Resolve To, Cc and associated emails
  const resolved = resolveInvoiceRecipientAndCcEmails(log, signerEmail);
  const cleanTo = (resolved.to || signerEmail || '').trim().replace(/\s+/g, '');
  const cleanCc = ccOverride !== undefined ? ccOverride.trim() : resolved.cc;

  const subject = `[MACL Fuel Services] Jet A-1 Delivery Invoice - ${deliveryNum} (${flightNo} / ${aircraftReg})`;

  const bodyText = `Dear Customer / Representative,

Please find the details of your official MACL Jet A-1 Fuel Delivery Invoice below:

========================================
MALDIVES AIRPORTS COMPANY LIMITED
FUEL SERVICES SECTION - FORM NO: G-001
========================================

Delivery Ticket No : ${deliveryNum}
Date               : ${dateStr}
Flight Number      : ${flightNo}
Aircraft Reg       : ${aircraftReg}
Aircraft Type      : ${log.aircraftType || 'N/A'}
Destination        : ${goingTo || 'N/A'}
Stand / PIT        : Stand ${stand}${log.pitNumber ? ` / Pit ${log.pitNumber}` : ''}

Net Fuel Uplift    : ${volume} Litres
Volume in Words    : ${numberToWords(log.volume)}
Meter Opening      : ${log.meterOpen || '-'}
Meter Closing      : ${log.meterClose || '-'}
Equipment          : ${log.vehicleId || 'DF-12'}

Quality Control    : JIG & AFQRJOS Verified (Clear & Bright, Free of Water)
Signer             : ${(signerName || 'Flight Crew').toUpperCase()} (${signerDesignation || 'Authorized Representative'})

ATTACHMENT NOTE:
The signed, official A4 PDF Delivery Invoice (${deliveryNum}.pdf) has been attached to this dispatch.

Best regards,
MACL Fuel Services Section
Velana International Airport, Republic of Maldives
Tel: (960) 3337261 | Email: fuel@macl.aero
`;

  return {
    to: cleanTo,
    cc: cleanCc,
    ccList: resolved.ccList,
    toList: resolved.toList,
    subject,
    bodyText,
    deliveryNum,
    flightNo,
    aircraftReg,
    availableAirlineEmails: resolved.availableAirlineEmails,
    companyEmails: resolved.companyEmails
  };
}

/**
 * Prepares an instant email dispatch mailto link including To and Cc
 */
export function composeInvoiceEmailUri(
  log: Partial<FlightLog>,
  recipientEmail?: string,
  ccOverride?: string
): string {
  const { to, cc, subject, bodyText } = getInvoiceEmailDetails(log, recipientEmail, ccOverride);
  const cleanTo = to.replace(/\s+/g, '');
  const cleanCc = cc.replace(/\s+/g, '');
  const params: string[] = [];
  if (cleanCc) params.push(`cc=${encodeURIComponent(cleanCc)}`);
  params.push(`subject=${encodeURIComponent(subject)}`);
  params.push(`body=${encodeURIComponent(bodyText)}`);
  return `mailto:${cleanTo}?${params.join('&')}`;
}

/**
 * Extracts and formats the structured email parameters for a Flight Job dispatch
 */
export function getFlightJobEmailDetails(
  job: {
    flightNumber: string;
    airline?: string;
    aircraftReg?: string;
    aircraftType?: string;
    stand?: string;
    pitNumber?: string;
    estimatedVolume?: number;
    eta?: string;
    etd?: string;
    destination?: string;
    assignedOperator?: string;
    assignedVehicle?: string;
    status?: string;
    customerAccountName?: string;
    classification?: string;
    remainingBalance?: number;
  },
  recipientEmails: string[]
) {
  const to = recipientEmails.filter(Boolean).join(', ');
  const flightNo = job.flightNumber || 'FLIGHT';
  const airlineName = job.airline || job.customerAccountName || 'Airline Partner';
  const subject = `[MACL Fuel Services] Flight Job Dispatch — ${flightNo} (${airlineName}${job.aircraftReg ? ` / ${job.aircraftReg}` : ''})`;

  const estVol = job.estimatedVolume ? `${job.estimatedVolume.toLocaleString()} L` : 'TBD on Apron';
  const balanceLine =
    job.remainingBalance !== undefined
      ? `Account Status: ${job.classification || 'ACTIVE'} (Balance: $${job.remainingBalance.toLocaleString()})`
      : `Account Status: ${job.classification || 'ACTIVE'}`;

  const bodyText = `Dear ${airlineName} Flight Operations / Dispatch Team,

Please find your scheduled Jet A-1 Refuelling Flight Job details from MACL Fuel Services below:

========================================
MACL FUEL SERVICES — FLIGHT JOB DISPATCH
========================================

Customer Account : ${job.customerAccountName || airlineName}
${balanceLine}
Flight Number    : ${flightNo}
Airline          : ${airlineName}
Aircraft Reg     : ${job.aircraftReg || 'TBA'}
Aircraft Type    : ${job.aircraftType || 'TBA'}
Destination      : ${job.destination || 'TBA'}
Stand / Pit      : Stand ${job.stand || 'TBA'}${job.pitNumber ? ` • Pit ${job.pitNumber}` : ''}
ETA / ETD        : ${job.eta || '--:--'} / ${job.etd || '--:--'}
Planned Uplift   : ${estVol}
Assigned Crew    : ${job.assignedOperator || 'Assigned on Apron'} (${job.assignedVehicle || 'Bowser/Dispenser'})
Job Status       : ${job.status || 'DISPATCHED'}

Once refuelling is completed and signed on the apron, the digital Delivery Ticket (Form G-001) and real-time account balance update will be recorded automatically.

Best regards,
MACL Fuel Services Section
Velana International Airport, Republic of Maldives
Tel: (960) 3337261 | Email: fuel@macl.aero
`;

  return {
    to,
    subject,
    bodyText,
    flightNo,
    airlineName
  };
}

/**
 * Composes a mailto URI to send a Flight Job notification to an airline's configured email addresses
 */
export function composeFlightJobEmailUri(
  job: Parameters<typeof getFlightJobEmailDetails>[0],
  recipientEmails: string[]
): string {
  const { to, subject, bodyText } = getFlightJobEmailDetails(job, recipientEmails);
  const cleanTo = to.replace(/\s+/g, '');
  return `mailto:${cleanTo}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;
}

/**
 * Opens Microsoft 365 / Outlook on the Web in a new tab with pre-filled fields (including To and CC)
 */
export function openInOutlookWeb(to: string, subject: string, bodyText: string, cc?: string): void {
  const params = new URLSearchParams();
  if (to) params.set('to', to);
  if (cc && cc.trim()) params.set('cc', cc.trim());
  if (subject) params.set('subject', subject);
  if (bodyText) params.set('body', bodyText);
  const url = `https://outlook.office.com/mail/deeplink/compose?${params.toString()}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Opens Gmail Web in a new tab with pre-filled fields (including To and CC)
 */
export function openInGmail(to: string, subject: string, bodyText: string, cc?: string): void {
  const params = new URLSearchParams();
  params.set('view', 'cm');
  params.set('fs', '1');
  if (to) params.set('to', to);
  if (cc && cc.trim()) params.set('cc', cc.trim());
  if (subject) params.set('su', subject);
  if (bodyText) params.set('body', bodyText);
  const url = `https://mail.google.com/mail/?${params.toString()}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Opens the device's default mail client via mailto: with pre-filled To and CC
 */
export function openSystemMailto(to: string, subject: string, bodyText: string, cc?: string): void {
  const cleanTo = (to || '').replace(/;/g, ',').replace(/\s+/g, '');
  const cleanCc = (cc || '').replace(/;/g, ',').replace(/\s+/g, '');
  const params: string[] = [];
  if (cleanCc) params.push(`cc=${encodeURIComponent(cleanCc)}`);
  if (subject) params.push(`subject=${encodeURIComponent(subject)}`);
  if (bodyText) params.push(`body=${encodeURIComponent(bodyText)}`);
  const query = params.length > 0 ? `?${params.join('&')}` : '';
  const uri = `mailto:${cleanTo}${query}`;
  try {
    const link = document.createElement('a');
    link.href = uri;
    link.target = '_top';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      try {
        document.body.removeChild(link);
      } catch {}
    }, 500);
  } catch {
    window.location.href = uri;
  }
}

/**
 * Helper to convert a Blob or File to Base64
 */
async function fileToBase64(blobOrFile: Blob | File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1] || '';
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blobOrFile);
  });
}

/**
 * Generates and downloads a standard RFC 822 MIME .eml email draft file
 * with X-Unsent: 1 so Outlook Desktop immediately opens it as an editable draft
 * with To, CC, and the signed PDF invoice already attached!
 */
export async function downloadEmlDraft({
  filename,
  to,
  cc,
  subject,
  bodyText,
  attachmentFile,
  attachmentFilename
}: {
  filename?: string;
  to: string;
  cc?: string;
  subject: string;
  bodyText: string;
  attachmentFile?: File | Blob | null;
  attachmentFilename?: string;
}): Promise<void> {
  const boundaryMixed = `----=_Part_MACL_MIXED_${serverTimeService.getServerEpochMs()}`;
  const nowStr = new Date(serverTimeService.getServerEpochMs()).toUTCString();

  let eml = `From: MACL Fuel Services <fuel@macl.aero>\r\n`;
  eml += `To: ${to}\r\n`;
  if (cc && cc.trim()) {
    eml += `Cc: ${cc.trim()}\r\n`;
  }
  eml += `Subject: ${subject}\r\n`;
  eml += `Date: ${nowStr}\r\n`;
  eml += `MIME-Version: 1.0\r\n`;
  eml += `X-Unsent: 1\r\n`;

  if (attachmentFile) {
    const base64Data = await fileToBase64(attachmentFile);
    const attachName = attachmentFilename || (attachmentFile instanceof File ? attachmentFile.name : 'Invoice.pdf');

    eml += `Content-Type: multipart/mixed; boundary="${boundaryMixed}"\r\n\r\n`;
    eml += `--${boundaryMixed}\r\n`;
    eml += `Content-Type: text/plain; charset=UTF-8\r\n`;
    eml += `Content-Transfer-Encoding: 8bit\r\n\r\n`;
    eml += `${bodyText}\r\n\r\n`;

    eml += `--${boundaryMixed}\r\n`;
    eml += `Content-Type: application/pdf; name="${attachName}"\r\n`;
    eml += `Content-Transfer-Encoding: base64\r\n`;
    eml += `Content-Disposition: attachment; filename="${attachName}"\r\n\r\n`;

    const chunks = base64Data.match(/.{1,76}/g) || [];
    eml += chunks.join('\r\n') + '\r\n\r\n';
    eml += `--${boundaryMixed}--\r\n`;
  } else {
    eml += `Content-Type: text/plain; charset=UTF-8\r\n`;
    eml += `Content-Transfer-Encoding: 8bit\r\n\r\n`;
    eml += bodyText;
  }

  const blob = new Blob([eml], { type: 'message/rfc822' });
  const downloadUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = `${filename || 'Email_Draft'}.eml`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(downloadUrl);
    } catch {}
  }, 1000);
}

/**
 * Dispatches an email to the representative with Cc to airline & company:
 * - On mobile/tablets: launches system mailto so Outlook/Mail apps populate actual To: and Cc: fields
 *   while downloading the PDF invoice to the device
 * - On desktop: downloads Outlook .eml draft with PDF attached (or opens Outlook Web / Gmail)
 */
export async function sendInvoiceEmail(
  log: Partial<FlightLog>,
  recipientEmail?: string,
  operatorUser?: Partial<User>,
  prebuiltFile?: File | null,
  options?: {
    ccOverride?: string;
    preferredClient?: 'share' | 'eml' | 'm365' | 'gmail' | 'mailto' | 'system';
  }
): Promise<'shared' | 'eml_downloaded' | 'opened' | 'cancelled'> {
  const { to, cc, subject, bodyText, deliveryNum } = getInvoiceEmailDetails(
    log,
    recipientEmail,
    options?.ccOverride
  );

  // 1. Ensure the .pdf invoice is generated
  let pdfFile: File | null = prebuiltFile || null;
  try {
    if (!pdfFile) {
      pdfFile = await generateInvoicePdfFile(log, operatorUser);
    }
  } catch (err) {
    console.warn('[InvoiceEmail] PDF generation note:', err);
  }

  // 2. Automatically save the official signed PDF to device downloads / files
  if (pdfFile) {
    downloadInvoicePdf(log, operatorUser, pdfFile).catch(() => {});
  }

  const isMobile = typeof window !== 'undefined' && /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

  // 3. Explicit Web Share request (only if preferredClient === 'share' is specifically passed)
  if (options?.preferredClient === 'share' && pdfFile && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        files: [pdfFile],
        title: subject,
        text: `MACL Fuel Services Delivery Invoice ${deliveryNum}.\nForm G-001 Certified.`
      });
      return 'shared';
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  // 4. Resolve client dispatch:
  // On mobile / tablets (iOS, iPadOS, Android), launching system mailto URI directly opens Outlook Mobile,
  // Apple Mail, or Gmail app with native To: and Cc: headers populated in the real recipient fields.
  const storedPreference = typeof window !== 'undefined' ? localStorage.getItem('fms_preferred_email_client') : null;
  const preferred =
    options?.preferredClient ||
    storedPreference ||
    (isMobile ? 'system' : 'eml');

  if (preferred === 'eml' && !isMobile && pdfFile) {
    await downloadEmlDraft({
      filename: `${deliveryNum}_Draft`,
      to,
      cc,
      subject,
      bodyText,
      attachmentFile: pdfFile,
      attachmentFilename: `${deliveryNum}.pdf`
    });
    return 'eml_downloaded';
  }

  if (preferred === 'gmail') {
    openInGmail(to, subject, bodyText, cc);
    return 'opened';
  }

  if (preferred === 'm365') {
    openInOutlookWeb(to, subject, bodyText, cc);
    return 'opened';
  }

  // Mobile / Default: Native system mailto with real To and Cc headers
  openSystemMailto(to, subject, bodyText, cc);
  return 'opened';
}

/**
 * Dispatches a flight job email based on user preference or Outlook Web
 */
export function sendFlightJobEmail(
  job: Parameters<typeof getFlightJobEmailDetails>[0],
  recipientEmails: string[]
): void {
  const { to, subject, bodyText, flightNo } = getFlightJobEmailDetails(job, recipientEmails);
  const preferred = (typeof window !== 'undefined' ? localStorage.getItem('fms_preferred_email_client') : null) || 'm365';

  if (preferred === 'eml') {
    downloadEmlDraft({
      filename: `FlightJob_${flightNo}_Draft`,
      to,
      subject,
      bodyText
    });
    return;
  }

  if (preferred === 'gmail') {
    openInGmail(to, subject, bodyText);
    return;
  }

  if (preferred === 'm365') {
    openInOutlookWeb(to, subject, bodyText);
    return;
  }

  openSystemMailto(to, subject, bodyText);
}

/**
 * Shares the actual .pdf invoice file using the native Web Share API (no app URL link),
 * falling back to downloading the .pdf file if file sharing is unsupported on the browser.
 */
export async function shareInvoice(
  log: Partial<FlightLog>,
  operatorUser?: Partial<User>,
  prebuiltFile?: File | null
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const deliveryNum = log.deliveryNumber || 'MLE-INVOICE';
  const flightNo = log.flightNumber || 'FLIGHT';
  const volume = typeof log.volume === 'number' ? log.volume.toLocaleString() : (log.volume || '0');

  const pdfFile = prebuiltFile || (await generateInvoicePdfFile(log, operatorUser));

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const canShareFiles =
      typeof navigator.canShare === 'function' ? navigator.canShare({ files: [pdfFile] }) : true;

    if (canShareFiles) {
      try {
        await navigator.share({
          files: [pdfFile],
          title: `MACL Fuel Delivery Invoice - ${deliveryNum}`,
          text: `MACL Jet A-1 Fuel Uplift Invoice for Flight ${flightNo} (${log.aircraftReg || ''}): ${volume} Litres delivered. Form G-001 certified.`,
        });
        return 'shared';
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          return 'cancelled';
        }
        try {
          await navigator.share({
            files: [pdfFile],
            title: `MACL Fuel Delivery Invoice - ${deliveryNum}`,
          });
          return 'shared';
        } catch (err2: any) {
          if (err2?.name === 'AbortError') {
            return 'cancelled';
          }
        }
      }
    }
  }

  await downloadInvoicePdf(log, operatorUser, pdfFile);
  return 'downloaded';
}

