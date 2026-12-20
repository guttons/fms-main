import { QcEquipmentCheck, QcLanguageMode, QcSamplingLog } from '../types';
import { HD_DAILY_NOTES, RF_DAILY_NOTES, getVehicleQcProfile } from '../constants/qcChecklists';
import { MACL_LOGO_BASE64 } from './maclLogoBase64';
import { escapeHtml } from '../utils/sanitize';
import { serverTimeService } from './serverTimeService';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function sanitizeSignature(val?: string | null): string {
  if (!val || typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function formatDateDisplay(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const mon = MONTHS_SHORT[parseInt(m[2], 10) - 1] || m[2];
    return `${m[3]}-${mon}-${m[1]}`;
  }
  return dateStr;
}

function formatDateTimeMvt(iso?: string | null): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      const mon = MONTHS_SHORT[p.month - 1] || '';
      return `${String(p.day).padStart(2, '0')}-${mon}-${p.year} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} MVT`;
    }
  } catch {}
  return iso;
}

function formatMonthLabel(monthKey: string): string {
  const m = String(monthKey || '').match(/^(\d{4})-(\d{2})/);
  if (!m) return monthKey;
  const idx = parseInt(m[2], 10) - 1;
  return `${MONTHS_LONG[idx] || m[2]} ${m[1]}`;
}

function getFarumaFontCss(): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `
    @font-face {
      font-family: 'Faruma';
      src: url('${origin}/fonts/Faruma.otf') format('opentype');
      font-weight: 400 700;
      font-style: normal;
      font-display: swap;
    }
    .dv {
      font-family: 'Faruma', 'MV Boli', sans-serif;
      direction: rtl;
      unicode-bidi: isolate;
      text-align: right;
      line-height: 1.65;
      font-weight: 400;
      color: #1e293b;
    }
  `;
}

function buildQcPdfTitle(equipment: string, dateStr: string, formNumber: string): string {
  const eq = (equipment || 'FLEET').trim().toUpperCase();
  const fullDate = formatDateDisplay(dateStr);
  const form = (formNumber || '').trim().toUpperCase();
  return `${eq} - ${fullDate} - ${form}`;
}

function getO003IEquipmentLabel(logs: QcSamplingLog[]): string {
  const uniqueEqs = Array.from(
    new Set(logs.map((l) => (l.equipmentId || '').trim().toUpperCase()).filter(Boolean))
  );
  return uniqueEqs.length === 1 ? uniqueEqs[0] : 'RF';
}

function resolveO003FullDate(
  equipmentId: string,
  monthKey: string,
  logs: QcSamplingLog[],
  operationalDate?: string
): string {
  if (operationalDate) return operationalDate;
  const matchingDates = logs
    .filter((l) => l.equipmentId.toUpperCase() === equipmentId.toUpperCase() && l.monthKey === monthKey && l.operationalDate)
    .map((l) => l.operationalDate)
    .sort();
  if (matchingDates.length > 0) return matchingDates[matchingDates.length - 1];
  return serverTimeService.getServerDate();
}

function openPrintDocument(html: string, fallbackTitle: string): boolean {
  const printWindow = window.open('', '_blank', 'width=1180,height=840');
  if (!printWindow) return false;
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.document.title = fallbackTitle;
  return true;
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. OM-001 — DAILY REFUELING EQUIPMENT CHECK LOG (RF & HD) — A4 PORTRAIT
//    Matches attached RF-02 / RF-16 (bilingual EN + Faruma DV) & HD-6 layouts
//    styled with MACL FMS design language (#002046 navy, #0369a1 sky, badges)
// ═════════════════════════════════════════════════════════════════════════════
export function generateOm001PdfHtml(
  check: QcEquipmentCheck,
  overrideLanguage?: QcLanguageMode
): string {
  const lang: QcLanguageMode = overrideLanguage || check.languageMode || (check.equipmentCategory === 'RF' ? 'bilingual' : 'en');
  const isHd = check.equipmentCategory === 'HD';
  const yearLabel = (check.operationalDate || serverTimeService.getServerDate()).slice(0, 4);
  const profile = getVehicleQcProfile(check.equipmentId);

  const autoItems = check.items.filter((i) => i.section === 'A');
  const refuelItems = check.items.filter((i) => i.section === 'B');
  const notes = isHd ? HD_DAILY_NOTES : RF_DAILY_NOTES;

  const renderStatusCell = (status: string) => {
    if (status === 'OK') {
      return `<span class="tick-ok">✓</span>`;
    }
    if (status === 'DEFECTIVE') {
      return `<span class="tick-fail">✗</span>`;
    }
    if (status === 'NA') {
      return `<span class="tick-na">N/A</span>`;
    }
    return `<span class="tick-empty"></span>`;
  };

  const renderSpecialRemark = (item: QcEquipmentCheck['items'][number]) => {
    const parts: string[] = [];

    if (item.meta?.warningLights && Object.keys(item.meta.warningLights).length > 0) {
      const chips = Object.entries(item.meta.warningLights)
        .map(([label, checked]) => `<span class="inline-chk"><span class="box ${checked ? 'box-on' : ''}">${checked ? '✓' : ''}</span>${escapeHtml(label)}</span>`)
        .join(' ');
      parts.push(`<div class="meta-line">${chips}</div>`);
    }

    if (item.meta?.bondingReels && Object.keys(item.meta.bondingReels).length > 0) {
      const chips = Object.entries(item.meta.bondingReels)
        .map(([label, checked]) => `<span class="inline-chk"><span class="box ${checked ? 'box-on' : ''}">${checked ? '✓' : ''}</span>${escapeHtml(label)}</span>`)
        .join(' ');
      parts.push(`<div class="meta-line"><strong>Reel:</strong> ${chips}</div>`);
    }

    if (item.meta?.interlockTested) {
      parts.push(`<div class="meta-line"><strong>Interlock Tested:</strong> ${escapeHtml(item.meta.interlockTested)}</div>`);
    }

    if (item.remark && item.remark.trim()) {
      parts.push(`<div class="${item.status === 'DEFECTIVE' ? 'defect-text' : ''}">${escapeHtml(item.remark.trim())}</div>`);
    }

    return parts.join('');
  };

  const renderRows = (items: QcEquipmentCheck['items']) =>
    items
      .map((item) => {
        const showEn = lang === 'en' || lang === 'bilingual' || isHd;
        const showDv = !isHd && (lang === 'dv' || lang === 'bilingual') && Boolean(item.labelDv);
        const rowClass = item.status === 'DEFECTIVE' ? 'row-defect' : '';
        return `
          <tr class="${rowClass}">
            <td class="col-sr">${item.srNo}</td>
            <td class="col-desc">
              ${showEn ? `<div class="desc-en">${escapeHtml(item.labelEn)}</div>` : ''}
              ${showDv ? `<div class="dv desc-dv">${escapeHtml(item.labelDv)}</div>` : ''}
            </td>
            <td class="col-act">
              ${showEn ? `<div class="act-en">${escapeHtml(item.actionEn)}</div>` : ''}
              ${showDv && item.actionDv ? `<div class="dv act-dv">${escapeHtml(item.actionDv)}</div>` : ''}
            </td>
            <td class="col-chk">${renderStatusCell(item.status)}</td>
            <td class="col-rem">${renderSpecialRemark(item)}</td>
          </tr>
        `;
      })
      .join('');

  const checkedSig = sanitizeSignature(check.checkedBySignature);
  const reviewedSig = sanitizeSignature(check.reviewedBySignature);
  const statusPillClass =
    check.status === 'APPROVED'
      ? 'pill-approved'
      : check.status === 'REJECTED'
      ? 'pill-rejected'
      : check.overallStatus === 'HOLD'
      ? 'pill-rejected'
      : 'pill-submitted';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(buildQcPdfTitle(check.equipmentId, check.operationalDate, check.formNumber || 'OM-001'))}</title>
  <style>
    ${getFarumaFontCss()}
    @page {
      size: A4 portrait;
      margin: 7mm 8mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, Helvetica, Arial, sans-serif;
      font-size: 8.5px;
      line-height: 1.25;
      color: #0f172a;
      background: #f1f5f9;
      margin: 0;
      padding: 0;
      min-height: 100%;
    }
    .page-wrap {
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      min-height: calc(100vh - 44px);
      padding: 16px;
    }
    .sheet {
      width: 100%;
      max-width: 794px;
      margin: 0 auto;
      border: 2px solid #002046;
      border-radius: 5px;
      overflow: hidden;
      background: #fff;
    }
    /* Header matching MACL FMS design language + reference layout */
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 12px;
      border-bottom: 2.5px solid #002046;
      background: linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%);
    }
    .brand-col {
      width: 34%;
    }
    .brand-col .dept {
      font-size: 10px;
      font-weight: 900;
      color: #002046;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .brand-col .sub1 {
      font-size: 8.5px;
      font-weight: 700;
      color: #0369a1;
      text-transform: uppercase;
    }
    .brand-col .sub2 {
      font-size: 8px;
      font-weight: 600;
      color: #475569;
      text-transform: uppercase;
    }
    .brand-col .date-line {
      margin-top: 5px;
      font-size: 8.5px;
      font-weight: 800;
      color: #0f172a;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 2px 6px;
      display: inline-block;
    }
    .center-col {
      width: 38%;
      text-align: center;
    }
    .doc-title {
      font-size: 12px;
      font-weight: 900;
      color: #002046;
      letter-spacing: 0.02em;
    }
    .doc-freq {
      font-size: 9.5px;
      font-weight: 800;
      color: #0369a1;
      margin-top: 1px;
    }
    .meta-badges {
      margin-top: 4px;
      display: flex;
      justify-content: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .pill {
      font-size: 7.5px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      padding: 1.5px 6px;
      border-radius: 99px;
      border: 1px solid #cbd5e1;
    }
    .pill-approved { background: #dcfce7; color: #166534; border-color: #86efac; }
    .pill-submitted { background: #e0f2fe; color: #075985; border-color: #7dd3fc; }
    .pill-rejected { background: #fee2e2; color: #991b1b; border-color: #fca5a5; }
    .pill-shift { background: #f1f5f9; color: #334155; border-color: #cbd5e1; }
    .right-col {
      width: 28%;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
    }
    .eq-hero {
      text-align: right;
    }
    .eq-code {
      font-size: 24px;
      font-weight: 950;
      color: #002046;
      letter-spacing: -0.03em;
      line-height: 0.95;
    }
    .eq-year {
      font-size: 11px;
      font-weight: 900;
      color: #dc2626;
      letter-spacing: 0.08em;
    }
    .logo-img {
      height: 38px;
      object-fit: contain;
    }

    /* Checklist Table */
    table.qc-table {
      width: 100%;
      border-collapse: collapse;
    }
    table.qc-table th,
    table.qc-table td {
      border: 0.8px solid #94a3b8;
      padding: 2.2px 5px;
      vertical-align: middle;
    }
    table.qc-table thead tr.hdr-top th {
      background: #002046;
      color: #ffffff;
      font-size: 8px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 4px 5px;
    }
    table.qc-table tr.sec-row td {
      background: #e0f2fe;
      color: #002046;
      font-size: 8.5px;
      font-weight: 900;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      padding: 3px 6px;
      border-top: 1.5px solid #002046;
      border-bottom: 1.2px solid #0369a1;
    }
    .col-sr { width: 5%; text-align: center; font-weight: 800; color: #334155; }
    .col-desc { width: 41%; }
    .col-act { width: 15%; }
    .col-chk { width: 7%; text-align: center; }
    .col-rem { width: 32%; font-size: 7.8px; color: #1e293b; }
    .desc-en { font-weight: 600; color: #0f172a; font-size: 8px; }
    .desc-dv { font-size: 8.8px; margin-top: 0.5px; }
    .act-en { font-weight: 600; color: #334155; font-size: 7.8px; }
    .act-dv { font-size: 8.2px; color: #475569; }
    .row-defect { background-color: #fef2f2 !important; }
    .defect-text { color: #b91c1c; font-weight: 700; }
    .tick-ok { color: #15803d; font-size: 11px; font-weight: 900; }
    .tick-fail { color: #dc2626; font-size: 11px; font-weight: 900; }
    .tick-na { color: #64748b; font-size: 7.5px; font-weight: 800; }
    .meta-line { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-bottom: 1px; }
    .inline-chk { display: inline-flex; align-items: center; gap: 2.5px; font-size: 7.5px; font-weight: 700; }
    .box {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 9px;
      height: 9px;
      border: 1px solid #334155;
      border-radius: 1.5px;
      font-size: 7.5px;
      font-weight: 900;
      line-height: 1;
    }
    .box-on { background: #0369a1; border-color: #0369a1; color: #fff; }

    /* Footer: Notes + Sign-Off */
    .footer-grid {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      border-top: 2px solid #002046;
      background: #f8fafc;
    }
    .notes-box {
      padding: 6px 8px;
      border-right: 1.5px solid #002046;
    }
    .notes-title {
      font-size: 8px;
      font-weight: 900;
      text-transform: uppercase;
      color: #002046;
      letter-spacing: 0.06em;
      margin-bottom: 3px;
    }
    .note-item { margin-bottom: 3px; }
    .note-en { font-size: 7.4px; color: #334155; font-weight: 600; }
    .note-dv { font-size: 8.2px; color: #0f172a; }
    .sign-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
    .sign-col {
      padding: 6px 8px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .sign-col:first-child {
      border-right: 1px solid #cbd5e1;
    }
    .sign-hdr {
      font-size: 8px;
      font-weight: 900;
      text-transform: uppercase;
      color: #0369a1;
      letter-spacing: 0.06em;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 2px;
      margin-bottom: 4px;
    }
    .sign-row {
      font-size: 7.6px;
      margin-bottom: 2px;
      display: flex;
      gap: 4px;
    }
    .sign-row .lbl { font-weight: 800; color: #475569; min-width: 30px; }
    .sign-row .val { font-weight: 700; color: #0f172a; }
    .sig-img-box {
      height: 30px;
      border-bottom: 1px dashed #94a3b8;
      display: flex;
      align-items: center;
      margin: 2px 0 3px 0;
    }
    .sig-img-box img {
      max-height: 28px;
      max-width: 100%;
      object-fit: contain;
    }
    .bottom-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 4px 10px;
      background: #002046;
      color: #ffffff;
      font-size: 7.8px;
      font-weight: 800;
      letter-spacing: 0.05em;
    }
    .print-toolbar {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 8px 12px;
      background: #0f172a;
      color: #fff;
    }
    .print-toolbar button {
      background: #0ea5e9;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 6px 14px;
      font-weight: 800;
      font-size: 11px;
      cursor: pointer;
    }
    @media print {
      .print-toolbar { display: none !important; }
      html, body {
        background: #fff !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100%;
        height: 100%;
      }
      .page-wrap {
        padding: 0 !important;
        margin: 0 !important;
        width: 100%;
        min-height: 100%;
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
      }
      .sheet {
        width: 100%;
        max-width: none;
        margin: auto;
      }
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <button onclick="window.print()">Print / Save as PDF</button>
    <button style="background:#334155" onclick="window.close()">Close</button>
  </div>
  <div class="page-wrap">
  <div class="sheet">
    <div class="header">
      <div class="brand-col">
        <div class="dept">FUEL SERVICES</div>
        <div class="sub1">VELANA INTERNATIONAL AIRPORT</div>
        <div class="sub2">${isHd ? 'REPUBLIC OF MALDIVES' : 'MALDIVES AIRPORTS COMPANY LTD'}</div>
        <div class="date-line">Date: ${escapeHtml(formatDateDisplay(check.operationalDate))} &nbsp;|&nbsp; Shift: ${escapeHtml(check.shift)}</div>
      </div>
      <div class="center-col">
        <div class="doc-title">Refueling Equipment Check Log</div>
        <div class="doc-freq">Frequency: Daily ${profile.hasAdBlue && !isHd ? '• AdBlue Equipped' : ''}</div>
        <div class="meta-badges">
          <span class="pill ${statusPillClass}">${escapeHtml(check.status)}</span>
          <span class="pill pill-shift">${check.defectCount > 0 ? `${check.defectCount} DEFECT(S)` : 'ALL CLEAR'}</span>
        </div>
      </div>
      <div class="right-col">
        <div class="eq-hero">
          <div class="eq-code">${escapeHtml(check.equipmentId)}</div>
          <div class="eq-year">${escapeHtml(yearLabel)}</div>
        </div>
        <img class="logo-img" src="${MACL_LOGO_BASE64}" alt="MACL Logo" />
      </div>
    </div>

    <table class="qc-table">
      <thead>
        <tr class="hdr-top">
          <th class="col-sr">Sr.no</th>
          <th class="col-desc">Description</th>
          <th class="col-act">Action</th>
          <th class="col-chk">EQ No<br/>${escapeHtml(check.equipmentId)}</th>
          <th class="col-rem">Check OK - ✓ , Defective - ✗ &nbsp;|&nbsp; Remarks</th>
        </tr>
      </thead>
      <tbody>
        <tr class="sec-row">
          <td colspan="5">(A) AUTOMOTIVE</td>
        </tr>
        ${renderRows(autoItems)}
        <tr class="sec-row">
          <td colspan="5">(B) REFUELING</td>
        </tr>
        ${renderRows(refuelItems)}
      </tbody>
    </table>

    <div class="footer-grid">
      <div class="notes-box">
        ${
          !isHd && lang === 'dv'
            ? `<div class="dv notes-title">މުހިންމު އިރުޝާދުތައް (OM-001):</div>`
            : `<div class="notes-title">Notes / Safety Directives:</div>`
        }
        ${notes
          .map((n) => {
            const showNoteEn = isHd || lang === 'en' || lang === 'bilingual';
            const showNoteDv = isHd || lang === 'dv' || lang === 'bilingual';
            return `
            <div class="note-item">
              ${showNoteEn ? `<div class="note-en">${escapeHtml(n.en)}</div>` : ''}
              ${showNoteDv ? `<div class="dv note-dv">${escapeHtml(n.dv)}</div>` : ''}
            </div>
          `;
          })
          .join('')}
        ${check.reviewNotes ? `<div class="note-item" style="margin-top:4px;padding-top:3px;border-top:1px dashed #cbd5e1"><strong style="font-size:7.5px;color:#0369a1">Supervisor Review Note:</strong> <span style="font-size:7.6px">${escapeHtml(check.reviewNotes)}</span></div>` : ''}
      </div>

      <div class="sign-grid">
        <div class="sign-col">
          <div>
            <div class="sign-hdr">Checked By (${isHd ? 'HD Operator' : 'RF Operator'})</div>
            <div class="sign-row"><span class="lbl">Name:</span><span class="val">${escapeHtml(check.checkedByName || '—')}</span></div>
            <div class="sign-row"><span class="lbl">RC No:</span><span class="val">${escapeHtml(check.checkedByRc || '—')}</span></div>
          </div>
          <div>
            <div class="sig-img-box">
              ${checkedSig ? `<img src="${checkedSig}" alt="Checked By Signature" />` : `<span style="font-size:7.5px;color:#94a3b8;font-style:italic">Digital Sign</span>`}
            </div>
            <div class="sign-row"><span class="lbl">Date:</span><span class="val">${escapeHtml(formatDateTimeMvt(check.checkedAt))}</span></div>
          </div>
        </div>

        <div class="sign-col">
          <div>
            <div class="sign-hdr">Reviewed By (Supervisor / Duty Incharge)</div>
            <div class="sign-row"><span class="lbl">Name:</span><span class="val">${escapeHtml(check.reviewedByName || 'Pending Review')}</span></div>
            <div class="sign-row"><span class="lbl">RC No:</span><span class="val">${escapeHtml(check.reviewedByRc || '—')}</span></div>
          </div>
          <div>
            <div class="sig-img-box">
              ${reviewedSig ? `<img src="${reviewedSig}" alt="Reviewed By Signature" />` : `<span style="font-size:7.5px;color:#94a3b8;font-style:italic">Awaiting Sign-off</span>`}
            </div>
            <div class="sign-row"><span class="lbl">Date:</span><span class="val">${escapeHtml(formatDateTimeMvt(check.reviewedAt))}</span></div>
          </div>
        </div>
      </div>
    </div>

    <div class="bottom-bar">
      <span>Reviewed by QC Unit: ${escapeHtml(check.qcUnitReviewedBy || '____________________________')}</span>
      <span>MACL FMS • JIG / IATA IGOM COMPLIANT</span>
      <span>FORM NO: ${escapeHtml(check.formNumber || 'OM-001')}</span>
    </div>
  </div>
  </div>
  <script>
    window.addEventListener('load', () => {
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => setTimeout(() => window.print(), 250));
      } else {
        setTimeout(() => window.print(), 400);
      }
    });
  </script>
</body>
</html>`;
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. O-003-I — REFUELLING EQUIPMENT DAILY SAMPLING AND QC LOG SHEET (OFFICERS)
//    A4 LANDSCAPE — Matches attached O-003-I layout + MACL FMS design language
// ═════════════════════════════════════════════════════════════════════════════
export function generateO003IPdfHtml(
  logs: QcSamplingLog[],
  operationalDate: string,
  qcUnitReviewer?: string
): string {
  const sorted = [...logs].sort((a, b) => (a.checkTime || '').localeCompare(b.checkTime || '') || a.equipmentId.localeCompare(b.equipmentId));
  const minRows = Math.max(12, sorted.length);

  const renderMark = (cond: boolean, isFail = false) =>
    cond ? `<span class="${isFail ? 'mark-fail' : 'mark-ok'}">${isFail ? '✗' : '✓'}</span>` : '';

  const renderSwd = (val?: string) => {
    if (val === 'OK') return `<span class="mark-ok">✓</span>`;
    if (val === 'NOT_OK') return `<span class="mark-fail">✗</span>`;
    if (val === 'NA') return `<span class="mark-na">-</span>`;
    return '';
  };

  const rowsHtml = Array.from({ length: minRows }, (_, idx) => {
    const log = sorted[idx];
    if (!log) {
      return `<tr>${'<td class="empty-cell">&nbsp;</td>'.repeat(25)}</tr>`;
    }
    const td = log.tankDrain;
    const fd = log.filterDrain;
    const densityDisplay =
      log.observedDensity !== null && log.observedDensity !== undefined
        ? `${log.observedDensity}${log.densityAt15C ? `<div class="sub-val">@15°C: ${log.densityAt15C}</div>` : ''}`
        : '—';

    return `
      <tr class="${log.overallResult === 'FAILED_HOLD' ? 'row-fail' : ''}">
        <td class="c-bold">${escapeHtml(log.checkCode)}</td>
        <td class="c-mono">${escapeHtml(log.checkTime)}</td>
        <td class="c-bold">${escapeHtml(log.equipmentId)}</td>

        <td>${td?.applicable ? escapeHtml(td.sampleSource || 'Sump') : '—'}</td>
        <td>${td?.applicable ? renderMark(td.water === 'Bright') : ''}</td>
        <td>${td?.applicable ? renderMark(td.water === 'Traces', true) : ''}</td>
        <td>${td?.applicable ? renderMark(td.water === 'Cloudy', true) : ''}</td>
        <td>${td?.applicable ? renderMark(td.sediments === 'Clean') : ''}</td>
        <td>${td?.applicable ? renderMark(td.sediments === 'Slight', true) : ''}</td>
        <td>${td?.applicable ? renderMark(td.sediments === 'Particulate', true) : ''}</td>
        <td>${td?.applicable ? renderSwd(td.swdCheck) : ''}</td>
        <td class="c-mono">${td?.applicable && td.qtyFlushedLtrs !== undefined && td.qtyFlushedLtrs !== '' ? escapeHtml(td.qtyFlushedLtrs) : ''}</td>
        <td>${td?.applicable ? renderSwd(td.finalSampleCB) : ''}</td>

        <td>${fd?.applicable ? escapeHtml(fd.sampleSource || 'FWS') : '—'}</td>
        <td>${fd?.applicable ? renderMark(fd.water === 'Bright') : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.water === 'Traces', true) : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.water === 'Cloudy', true) : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.sediments === 'Clean') : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.sediments === 'Slight', true) : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.sediments === 'Particulate', true) : ''}</td>
        <td>${fd?.applicable ? renderSwd(fd.swdCheck) : ''}</td>
        <td class="c-mono">${fd?.applicable && fd.qtyFlushedLtrs !== undefined && fd.qtyFlushedLtrs !== '' ? escapeHtml(fd.qtyFlushedLtrs) : ''}</td>
        <td>${fd?.applicable ? renderSwd(fd.finalSampleCB) : ''}</td>

        <td class="c-mono">${densityDisplay}</td>
        <td class="c-mono">${log.observedTempC !== null && log.observedTempC !== undefined ? `${log.observedTempC}°C` : '—'}</td>
      </tr>
    `;
  });

  // Note: full 28 columns matching Image 4 (Action Taken Remarks, Done By, Checked By)
  const fullRowsHtml = Array.from({ length: minRows }, (_, idx) => {
    const log = sorted[idx];
    if (!log) {
      return `<tr>${'<td class="empty-cell">&nbsp;</td>'.repeat(28)}</tr>`;
    }
    const td = log.tankDrain;
    const fd = log.filterDrain;
    const densityDisplay =
      log.observedDensity !== null && log.observedDensity !== undefined
        ? `${log.observedDensity}${log.densityAt15C ? `<div class="sub-val">@15°: ${log.densityAt15C}</div>` : ''}`
        : '—';

    return `
      <tr class="${log.overallResult === 'FAILED_HOLD' ? 'row-fail' : ''}">
        <td class="c-bold">${escapeHtml(log.checkCode)}</td>
        <td class="c-mono">${escapeHtml(log.checkTime)}</td>
        <td class="c-bold">${escapeHtml(log.equipmentId)}</td>

        <td>${td?.applicable ? escapeHtml(td.sampleSource || 'Tank') : '—'}</td>
        <td>${td?.applicable ? renderMark(td.water === 'Bright') : ''}</td>
        <td>${td?.applicable ? renderMark(td.water === 'Traces', true) : ''}</td>
        <td>${td?.applicable ? renderMark(td.water === 'Cloudy', true) : ''}</td>
        <td>${td?.applicable ? renderMark(td.sediments === 'Clean') : ''}</td>
        <td>${td?.applicable ? renderMark(td.sediments === 'Slight', true) : ''}</td>
        <td>${td?.applicable ? renderMark(td.sediments === 'Particulate', true) : ''}</td>
        <td>${td?.applicable ? renderSwd(td.swdCheck) : ''}</td>
        <td class="c-mono">${td?.applicable && td.qtyFlushedLtrs !== undefined && td.qtyFlushedLtrs !== '' ? escapeHtml(td.qtyFlushedLtrs) : ''}</td>
        <td>${td?.applicable ? renderSwd(td.finalSampleCB) : ''}</td>

        <td>${fd?.applicable ? escapeHtml(fd.sampleSource || 'Filter') : '—'}</td>
        <td>${fd?.applicable ? renderMark(fd.water === 'Bright') : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.water === 'Traces', true) : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.water === 'Cloudy', true) : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.sediments === 'Clean') : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.sediments === 'Slight', true) : ''}</td>
        <td>${fd?.applicable ? renderMark(fd.sediments === 'Particulate', true) : ''}</td>
        <td>${fd?.applicable ? renderSwd(fd.swdCheck) : ''}</td>
        <td class="c-mono">${fd?.applicable && fd.qtyFlushedLtrs !== undefined && fd.qtyFlushedLtrs !== '' ? escapeHtml(fd.qtyFlushedLtrs) : ''}</td>
        <td>${fd?.applicable ? renderSwd(fd.finalSampleCB) : ''}</td>

        <td class="c-mono">${densityDisplay}</td>
        <td class="c-mono">${log.observedTempC !== null && log.observedTempC !== undefined ? `${log.observedTempC}°C` : '—'}</td>
        <td class="c-left">${escapeHtml(log.remarks || (log.overallResult === 'C&B_PASS' ? 'Clear & Bright' : ''))}</td>
        <td class="c-sig">
          ${sanitizeSignature(log.doneBySignature) ? `<img src="${sanitizeSignature(log.doneBySignature)}" alt="Done By Signature" style="max-height:22px;max-width:90px;object-fit:contain;display:block;margin:0 auto 1px;" />` : ''}
          <div class="sig-name">${escapeHtml(log.doneByName || '—')}</div>
          ${log.doneByRc ? `<div class="sub-val">${escapeHtml(log.doneByRc)}</div>` : ''}
        </td>
        <td class="c-sig">
          ${sanitizeSignature(log.reviewedBySignature) ? `<img src="${sanitizeSignature(log.reviewedBySignature)}" alt="Reviewed By Signature" style="max-height:22px;max-width:90px;object-fit:contain;display:block;margin:0 auto 1px;" />` : ''}
          <div class="sig-name">${escapeHtml(log.reviewedByName || 'Pending')}</div>
          ${log.reviewedByRc ? `<div class="sub-val">${escapeHtml(log.reviewedByRc)}</div>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  void rowsHtml;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(buildQcPdfTitle(getO003IEquipmentLabel(logs), operationalDate, 'O-003-I'))}</title>
  <style>
    @page { size: A4 landscape; margin: 6mm 7mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Arial, sans-serif; font-size: 7.5px; color: #0f172a; margin: 0; padding: 0; background: #f1f5f9; min-height: 100%; }
    .page-wrap { display: flex; flex-direction: column; justify-content: center; align-items: center; min-height: calc(100vh - 44px); padding: 16px; }
    .sheet { width: 100%; max-width: 1122px; margin: 0 auto; border: 2px solid #002046; border-radius: 5px; overflow: hidden; background: #fff; }
    .header {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 12px; border-bottom: 2px solid #002046;
      background: linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%);
    }
    .brand { width: 28%; }
    .brand .t1 { font-size: 9.5px; font-weight: 900; color: #002046; }
    .brand .t2 { font-size: 8px; font-weight: 700; color: #0369a1; }
    .brand .t3 { font-size: 7.5px; font-weight: 600; color: #475569; }
    .title-wrap { width: 44%; text-align: center; }
    .title-wrap h1 {
      margin: 0; font-size: 12.5px; font-weight: 900; color: #002046;
      letter-spacing: 0.04em; text-transform: uppercase;
      border-bottom: 2px solid #0369a1; display: inline-block; padding-bottom: 2px;
    }
    .right-wrap { width: 28%; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
    .right-wrap img { height: 32px; object-fit: contain; }
    .meta-box { font-size: 8px; font-weight: 800; color: #0f172a; background: #fff; border: 1px solid #cbd5e1; padding: 2px 8px; border-radius: 4px; }

    table.log-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    table.log-table th, table.log-table td {
      border: 0.7px solid #94a3b8;
      padding: 2px 2px;
      text-align: center;
      vertical-align: middle;
      overflow: hidden;
      word-wrap: break-word;
    }
    table.log-table thead th { background: #002046; color: #fff; font-weight: 800; font-size: 6.8px; text-transform: uppercase; }
    table.log-table thead tr.tier2 th { background: #0c4a6e; font-size: 6.4px; }
    table.log-table thead tr.tier3 th { background: #e0f2fe; color: #002046; font-size: 6.2px; }
    .v-text { writing-mode: vertical-rl; transform: rotate(180deg); white-space: nowrap; padding: 3px 1px !important; height: 42px; }
    .empty-cell { height: 18px; }
    .c-bold { font-weight: 800; color: #002046; }
    .c-mono { font-family: monospace; font-weight: 700; }
    .c-left { text-align: left !important; padding-left: 4px !important; font-size: 7px; }
    .c-sig { font-size: 6.8px; line-height: 1.15; }
    .sig-name { font-weight: 800; color: #0f172a; }
    .sub-val { font-size: 6px; color: #475569; font-weight: 600; }
    .mark-ok { color: #15803d; font-weight: 900; font-size: 9px; }
    .mark-fail { color: #dc2626; font-weight: 900; font-size: 9px; }
    .mark-na { color: #64748b; font-weight: 700; }
    .row-fail { background: #fef2f2 !important; }

    .footer {
      display: grid; grid-template-columns: 2.3fr 1fr;
      border-top: 2px solid #002046; padding: 6px 10px; gap: 10px;
      background: #f8fafc; font-size: 7px;
    }
    .codes-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px 8px; margin-top: 3px; }
    .abbr-box { border-left: 1px solid #cbd5e1; padding-left: 8px; }
    .bottom-bar {
      display: flex; justify-content: space-between; align-items: center;
      padding: 4px 10px; background: #002046; color: #fff; font-size: 7.5px; font-weight: 800;
    }
    .print-toolbar { display: flex; justify-content: flex-end; gap: 8px; padding: 8px 12px; background: #0f172a; }
    .print-toolbar button { background: #0ea5e9; color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-weight: 800; font-size: 11px; cursor: pointer; }
    @media print {
      .print-toolbar { display: none !important; }
      html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; width: 100%; height: 100%; }
      .page-wrap { padding: 0 !important; margin: 0 !important; width: 100%; min-height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center; }
      .sheet { width: 100%; max-width: none; margin: auto; }
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <button onclick="window.print()">Print / Save as PDF</button>
    <button style="background:#334155" onclick="window.close()">Close</button>
  </div>
  <div class="page-wrap">
  <div class="sheet">
    <div class="header">
      <div class="brand">
        <div class="t1">FUEL SERVICES</div>
        <div class="t2">VELANA INTERNATIONAL AIRPORT</div>
        <div class="t3">MALDIVES AIRPORTS COMPANY LTD</div>
      </div>
      <div class="title-wrap">
        <h1>REFUELLING EQUIPMENT - DAILY SAMPLING AND QC LOG SHEET</h1>
      </div>
      <div class="right-wrap">
        <img src="${MACL_LOGO_BASE64}" alt="MACL Logo" />
        <div class="meta-box">DATE: ${escapeHtml(formatDateDisplay(operationalDate))} &nbsp;|&nbsp; PAGE: 1 of 1</div>
      </div>
    </div>

    <table class="log-table">
      <thead>
        <tr>
          <th rowspan="3" style="width:2.8%">CHECK CODE</th>
          <th rowspan="3" style="width:3.4%">TIME</th>
          <th rowspan="3" style="width:4.0%">EQUIP.</th>
          <th colspan="10">TANK DRAIN</th>
          <th colspan="10">FILTER VESSEL DRAIN</th>
          <th colspan="2">CONTROL CHECKS</th>
          <th rowspan="3" style="width:12%">ACTION TAKEN REMARKS</th>
          <th rowspan="3" style="width:7%">DONE BY</th>
          <th rowspan="3" style="width:8%">CHECKED BY<br/>(Supervisor / Duty Manager)</th>
        </tr>
        <tr class="tier2">
          <th rowspan="2" style="width:3.2%">SAMPLE SOURCE</th>
          <th colspan="3">WATER</th>
          <th colspan="3">SEDIMENTS</th>
          <th rowspan="2" style="width:2.3%">SWD</th>
          <th colspan="2">ACTIONS</th>
          <th rowspan="2" style="width:3.2%">SAMPLE SOURCE</th>
          <th colspan="3">WATER</th>
          <th colspan="3">SEDIMENTS</th>
          <th rowspan="2" style="width:2.3%">SWD</th>
          <th colspan="2">ACTIONS</th>
          <th rowspan="2" style="width:4.8%">Observed Density</th>
          <th rowspan="2" style="width:3.5%">Observed Temp</th>
        </tr>
        <tr class="tier3">
          <th class="v-text" style="width:2%">Bright</th>
          <th class="v-text" style="width:2%">Traces</th>
          <th class="v-text" style="width:2%">Cloudy</th>
          <th class="v-text" style="width:2%">Clean</th>
          <th class="v-text" style="width:2%">Slight</th>
          <th class="v-text" style="width:2%">Partic.</th>
          <th style="width:3.2%">QTY FLUSH (L)</th>
          <th style="width:3.0%">FINAL (C&B)</th>
          <th class="v-text" style="width:2%">Bright</th>
          <th class="v-text" style="width:2%">Traces</th>
          <th class="v-text" style="width:2%">Cloudy</th>
          <th class="v-text" style="width:2%">Clean</th>
          <th class="v-text" style="width:2%">Slight</th>
          <th class="v-text" style="width:2%">Partic.</th>
          <th style="width:3.2%">QTY FLUSH (L)</th>
          <th style="width:3.0%">FINAL (C&B)</th>
        </tr>
      </thead>
      <tbody>
        ${fullRowsHtml}
      </tbody>
    </table>

    <div class="footer">
      <div>
        <div><strong>NOTE:</strong> Draining shall be carried out at full flow from the low point of vehicle tanks and under pressure from the sump of filter water separators, and the inlet side of DDF+EWS filters.</div>
        <div style="margin-top:4px;font-weight:900;color:#002046">CHECK CODES FOR REFUELLERS:</div>
        <div class="codes-grid">
          <div><strong>1.</strong> DAILY MORNING (FILTER SUMP/INLET &amp; TANK DRAIN)</div>
          <div><strong>3.</strong> AFTER VEHICLE LOADING (TANK ONLY)</div>
          <div><strong>4B.</strong> AFTER REFUELLING (FILTER SUMP/UPSTREAM)</div>
          <div><strong>2.</strong> AFTER HEAVY RAINS (TANK ONLY)</div>
          <div><strong>4.</strong> BEFORE REFUELLING (AT BASE)</div>
          <div><strong>5.</strong> BEFORE UNLOADING</div>
          <div><strong>2A.</strong> AFTER VEHICLE WASHING (TANK ONLY)</div>
          <div><strong>4A.</strong> WHILE REFUELLING (DOWNSTREAM FILTER)</div>
          <div>&nbsp;</div>
        </div>
      </div>
      <div class="abbr-box">
        <div style="font-weight:900;color:#002046;margin-bottom:2px">ABBREVIATIONS &amp; CODES</div>
        <div><strong>CWD / SWD</strong> = CHEMICAL WATER DETECTOR</div>
        <div><strong>C &amp; B</strong> = CLEAR AND BRIGHT</div>
        <div><strong style="color:#15803d">✓</strong> = OK &nbsp;&nbsp;|&nbsp;&nbsp; <strong style="color:#dc2626">✗</strong> = NOT OK</div>
        <div style="margin-top:3px;font-weight:800;color:#0369a1">(RETENTION PERIOD - SIX MONTHS)</div>
      </div>
    </div>

    <div class="bottom-bar">
      <span>Reviewed By (QC Unit): ${escapeHtml(qcUnitReviewer || '____________________________')}</span>
      <span>MACL FMS • AVIATION FUEL QC LOG</span>
      <span>FORM NO: O-003-I</span>
    </div>
  </div>
  </div>
  <script>
    window.addEventListener('load', () => setTimeout(() => window.print(), 300));
  </script>
</body>
</html>`;
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. O-003 — AVIATION FUEL QUALITY CONTROL CHECK (JET A-1) — HD OPERATORS
//    A4 LANDSCAPE — Monthly Days 1..31 Sheet matching attached O-003 layout
// ═════════════════════════════════════════════════════════════════════════════
export function generateO003MonthlyPdfHtml(
  equipmentId: string,
  monthKey: string,
  logs: QcSamplingLog[],
  operationalDate?: string
): string {
  // Build day map 1..31 (if multiple entries exist on a day, render all entries for that day!)
  const byDay = new Map<number, QcSamplingLog[]>();
  logs
    .filter((l) => l.equipmentId.toUpperCase() === equipmentId.toUpperCase() && l.monthKey === monthKey)
    .sort((a, b) => (a.checkTime || '').localeCompare(b.checkTime || ''))
    .forEach((l) => {
      const list = byDay.get(l.dayOfMonth) || [];
      list.push(l);
      byDay.set(l.dayOfMonth, list);
    });

  const renderMark = (cond: boolean, isFail = false) =>
    cond ? `<span class="${isFail ? 'mark-fail' : 'mark-ok'}">${isFail ? '✗' : '✓'}</span>` : '';

  const renderSwd = (val?: string) => {
    if (val === 'OK') return `<span class="mark-ok">✓</span>`;
    if (val === 'NOT_OK') return `<span class="mark-fail">✗</span>`;
    if (val === 'NA') return `<span class="mark-na">-</span>`;
    return '';
  };

  const rows: string[] = [];
  for (let day = 1; day <= 31; day++) {
    const entries = byDay.get(day);
    if (!entries || entries.length === 0) {
      rows.push(`<tr><td class="c-day">${day}</td>${'<td class="empty-cell">&nbsp;</td>'.repeat(19)}</tr>`);
    } else {
      entries.forEach((log) => {
        const hs = log.hdSample;
        const checkerText = [
          log.doneByName || '',
          log.reviewedByName ? `Rev: ${log.reviewedByName}` : '',
        ]
          .filter(Boolean)
          .join(' / ');

        rows.push(`
          <tr class="${log.overallResult === 'FAILED_HOLD' ? 'row-fail' : ''}">
            <td class="c-day">${day}</td>
            <td class="c-bold">${escapeHtml(log.checkCode)}</td>
            <td class="c-mono">${escapeHtml(log.checkTime)}</td>
            <td>${escapeHtml(hs?.sampleSource || 'Filter Sump')}</td>
            <td>${renderMark(hs?.water === 'Bright')}</td>
            <td>${renderMark(hs?.water === 'Traces', true)}</td>
            <td>${renderMark(hs?.water === 'Cloudy', true)}</td>
            <td>${renderMark(hs?.sediments === 'Clean')}</td>
            <td>${renderMark(hs?.sediments === 'Slight', true)}</td>
            <td>${renderMark(hs?.sediments === 'Particulate', true)}</td>
            <td>${renderSwd(hs?.swdCheck)}</td>
            <td class="c-mono">${log.observedDensity ?? ''}</td>
            <td class="c-mono">${log.observedTempC ?? ''}</td>
            <td class="c-mono">${log.densityAt15C ?? ''}</td>
            <td class="c-mono">${log.conductivityCu ?? ''}</td>
            <td class="c-mono">${hs?.qtyFlushedLtrs !== undefined && hs?.qtyFlushedLtrs !== '' ? escapeHtml(hs.qtyFlushedLtrs) : ''}</td>
            <td>${renderSwd(hs?.finalSampleCB)}</td>
            <td class="c-mono">${escapeHtml(hs?.settlingFrom || '')}</td>
            <td class="c-mono">${escapeHtml(hs?.settlingTo || '')}</td>
            <td class="c-left">${escapeHtml(log.remarks || '')}${checkerText ? `<div class="checker-sub">${escapeHtml(checkerText)}</div>` : ''}</td>
          </tr>
        `);
      });
    }
  }

  // Note: Separate Checked By column matches Image 3's 21 columns exactly! Let's render 21 exact columns:
  const exactRows: string[] = [];
  for (let day = 1; day <= 31; day++) {
    const entries = byDay.get(day);
    if (!entries || entries.length === 0) {
      exactRows.push(`<tr><td class="c-day">${day}</td>${'<td class="empty-cell">&nbsp;</td>'.repeat(20)}</tr>`);
    } else {
      entries.forEach((log) => {
        const hs = log.hdSample;
        exactRows.push(`
          <tr class="${log.overallResult === 'FAILED_HOLD' ? 'row-fail' : ''}">
            <td class="c-day">${day}</td>
            <td class="c-bold">${escapeHtml(log.checkCode)}</td>
            <td class="c-mono">${escapeHtml(log.checkTime)}</td>
            <td>${escapeHtml(hs?.sampleSource || 'Filter')}</td>
            <td>${renderMark(hs?.water === 'Bright')}</td>
            <td>${renderMark(hs?.water === 'Traces', true)}</td>
            <td>${renderMark(hs?.water === 'Cloudy', true)}</td>
            <td>${renderMark(hs?.sediments === 'Clean')}</td>
            <td>${renderMark(hs?.sediments === 'Slight', true)}</td>
            <td>${renderMark(hs?.sediments === 'Particulate', true)}</td>
            <td>${renderSwd(hs?.swdCheck)}</td>
            <td class="c-mono">${log.observedDensity ?? ''}</td>
            <td class="c-mono">${log.observedTempC ?? ''}</td>
            <td class="c-mono">${log.densityAt15C ?? ''}</td>
            <td class="c-mono">${log.conductivityCu ?? ''}</td>
            <td class="c-mono">${hs?.qtyFlushedLtrs !== undefined && hs?.qtyFlushedLtrs !== '' ? escapeHtml(hs.qtyFlushedLtrs) : ''}</td>
            <td>${renderSwd(hs?.finalSampleCB)}</td>
            <td class="c-mono">${escapeHtml(hs?.settlingFrom || '')}</td>
            <td class="c-mono">${escapeHtml(hs?.settlingTo || '')}</td>
            <td class="c-left">${escapeHtml(log.remarks || '')}</td>
            <td class="c-sig">
              ${sanitizeSignature(log.doneBySignature) ? `<img src="${sanitizeSignature(log.doneBySignature)}" alt="Done By Signature" style="max-height:22px;max-width:90px;object-fit:contain;display:block;margin:0 auto 1px;" />` : ''}
              <div class="sig-name">${escapeHtml(log.doneByName || '—')}</div>
              ${log.reviewedByName ? `<div class="checker-sub">Rev: ${escapeHtml(log.reviewedByName)}</div>` : ''}
            </td>
          </tr>
        `);
      });
    }
  }
  void rows;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(buildQcPdfTitle(equipmentId, resolveO003FullDate(equipmentId, monthKey, logs, operationalDate), 'O-003'))}</title>
  <style>
    @page { size: A4 landscape; margin: 5.5mm 6.5mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Arial, sans-serif; font-size: 7.4px; color: #0f172a; margin: 0; padding: 0; background: #f1f5f9; min-height: 100%; }
    .page-wrap { display: flex; flex-direction: column; justify-content: center; align-items: center; min-height: calc(100vh - 44px); padding: 16px; }
    .sheet { width: 100%; max-width: 1122px; margin: 0 auto; border: 2px solid #002046; border-radius: 5px; overflow: hidden; background: #fff; }
    .top-header {
      display: flex; justify-content: space-between; align-items: flex-start;
      padding: 7px 12px 6px 12px; border-bottom: 2px solid #002046;
      background: linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%);
    }
    .left-brand { width: 32%; }
    .left-brand .t1 { font-size: 9.5px; font-weight: 900; color: #002046; }
    .left-brand .t2 { font-size: 8px; font-weight: 700; color: #0369a1; }
    .left-brand .t3 { font-size: 7.5px; font-weight: 600; color: #475569; margin-bottom: 4px; }
    .meta-line { font-size: 9px; font-weight: 900; color: #002046; margin-top: 2px; }
    .meta-val { color: #0369a1; font-family: monospace; border-bottom: 1px dashed #64748b; padding: 0 8px 0 3px; }
    .mid-title { width: 40%; text-align: center; padding-top: 4px; }
    .mid-title h1 {
      margin: 0; font-size: 13px; font-weight: 900; color: #002046;
      letter-spacing: 0.04em; text-transform: uppercase;
      border-bottom: 2px solid #0369a1; display: inline-block; padding-bottom: 2px;
    }
    .right-jet { width: 28%; display: flex; flex-direction: column; align-items: flex-end; gap: 5px; }
    .right-jet img { height: 32px; object-fit: contain; }
    .jet-badge {
      background: #0f172a; color: #ffffff; font-size: 16px; font-weight: 950;
      letter-spacing: 0.08em; padding: 3px 16px; border-radius: 3px;
    }

    table.o003-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    table.o003-table th, table.o003-table td {
      border: 0.65px solid #94a3b8;
      padding: 1.4px 2px;
      text-align: center;
      vertical-align: middle;
      overflow: hidden;
    }
    table.o003-table thead th { background: #002046; color: #fff; font-size: 6.8px; font-weight: 800; }
    table.o003-table thead tr.tier2 th { background: #0c4a6e; font-size: 6.4px; }
    table.o003-table thead tr.tier3 th { background: #e0f2fe; color: #002046; font-size: 6.2px; }
    .v-text { writing-mode: vertical-rl; transform: rotate(180deg); white-space: nowrap; height: 42px; padding: 2px 1px !important; }
    .empty-cell { height: 12.2px; }
    .c-day { font-weight: 900; color: #002046; background: #f8fafc; }
    .c-bold { font-weight: 800; color: #0369a1; }
    .c-mono { font-family: monospace; font-weight: 700; font-size: 6.8px; }
    .c-left { text-align: left !important; padding-left: 4px !important; font-size: 6.8px; }
    .c-sig { font-size: 6.6px; line-height: 1.1; }
    .sig-name { font-weight: 800; color: #0f172a; }
    .checker-sub { font-size: 5.8px; color: #0369a1; font-weight: 700; }
    .mark-ok { color: #15803d; font-weight: 900; font-size: 8.5px; }
    .mark-fail { color: #dc2626; font-weight: 900; font-size: 8.5px; }
    .mark-na { color: #64748b; }
    .row-fail { background: #fef2f2 !important; }

    .legend-footer {
      border-top: 1.5px solid #002046; padding: 5px 10px; background: #f8fafc; font-size: 6.5px;
    }
    .notes-strip { display: flex; justify-content: space-between; margin-bottom: 4px; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
    .legend-cols { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
    .legend-cols h4 { margin: 0 0 2px 0; font-size: 6.8px; color: #002046; text-transform: uppercase; }
    .bottom-bar {
      display: flex; justify-content: space-between; align-items: center;
      padding: 3.5px 10px; background: #002046; color: #fff; font-size: 7.4px; font-weight: 800;
    }
    .print-toolbar { display: flex; justify-content: flex-end; gap: 8px; padding: 8px 12px; background: #0f172a; }
    .print-toolbar button { background: #0ea5e9; color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-weight: 800; font-size: 11px; cursor: pointer; }
    @media print {
      .print-toolbar { display: none !important; }
      html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; width: 100%; height: 100%; }
      .page-wrap { padding: 0 !important; margin: 0 !important; width: 100%; min-height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center; }
      .sheet { width: 100%; max-width: none; margin: auto; }
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <button onclick="window.print()">Print / Save as PDF</button>
    <button style="background:#334155" onclick="window.close()">Close</button>
  </div>
  <div class="page-wrap">
  <div class="sheet">
    <div class="top-header">
      <div class="left-brand">
        <div class="t1">FUEL SERVICES</div>
        <div class="t2">VELANA INTERNATIONAL AIRPORT</div>
        <div class="t3">REPUBLIC OF MALDIVES</div>
        <div class="meta-line">Equipment ID: <span class="meta-val">${escapeHtml(equipmentId)}</span> &nbsp; Month: <span class="meta-val">${escapeHtml(formatMonthLabel(monthKey))}</span></div>
      </div>
      <div class="mid-title">
        <h1>AVIATION FUEL QUALITY CONTROL CHECK</h1>
      </div>
      <div class="right-jet">
        <img src="${MACL_LOGO_BASE64}" alt="MACL Logo" />
        <div class="jet-badge">JET A-1</div>
      </div>
    </div>

    <table class="o003-table">
      <thead>
        <tr>
          <th rowspan="3" style="width:2.5%">Day</th>
          <th rowspan="3" class="v-text" style="width:2.8%">Check Code</th>
          <th rowspan="3" style="width:4%">Time</th>
          <th rowspan="3" class="v-text" style="width:4.2%">Sample Source</th>
          <th colspan="6">FUEL SAMPLE OBSERVATIONS — Initial Results (Note 1)</th>
          <th colspan="5">Control Checks</th>
          <th colspan="2">ACTION</th>
          <th colspan="2">SETTLING TIME</th>
          <th rowspan="3" style="width:18%">REMARKS<br/><span style="font-weight:500;font-size:5.8px">(Details of unusual results &amp; reasons, incl. breakdowns)</span></th>
          <th rowspan="3" style="width:10.5%">Checked by: Name</th>
        </tr>
        <tr class="tier2">
          <th colspan="3">Water</th>
          <th colspan="3">Sediments</th>
          <th rowspan="2" class="v-text" style="width:2.8%">SWD Check</th>
          <th rowspan="2" class="v-text" style="width:4%">Density</th>
          <th rowspan="2" class="v-text" style="width:3.2%">Temp °C</th>
          <th rowspan="2" class="v-text" style="width:4.2%">Density @ 15°C</th>
          <th rowspan="2" class="v-text" style="width:4.2%">Conductivity (pS/m : CU)</th>
          <th rowspan="2" style="width:5.4%">Est. Qty Flushed (Litres)</th>
          <th rowspan="2" style="width:5.4%">Note 2: Final Sample (C&amp;B)</th>
          <th rowspan="2" style="width:3.6%">From</th>
          <th rowspan="2" style="width:3.6%">To</th>
        </tr>
        <tr class="tier3">
          <th class="v-text" style="width:2.3%">Bright</th>
          <th class="v-text" style="width:2.3%">Traces</th>
          <th class="v-text" style="width:2.3%">Cloudy</th>
          <th class="v-text" style="width:2.3%">Clean</th>
          <th class="v-text" style="width:2.3%">Slight</th>
          <th class="v-text" style="width:2.3%">Particulate</th>
        </tr>
      </thead>
      <tbody>
        ${exactRows.join('')}
      </tbody>
    </table>

    <div class="legend-footer">
      <div class="notes-strip">
        <div>
          <strong>Note 1:</strong> If Sediments (dirt) or water found, sampling procedure should be repeated. &nbsp;|&nbsp;
          <strong>Note 2:</strong> Final Sample drawn should NOT contain "Dirt &amp; Water", it should appear as "CLEAR &amp; BRIGHT" (C&amp;B).
        </div>
        <div><strong>Results OK:</strong> <span class="mark-ok">✓</span> &nbsp; <strong>NOT OK:</strong> <span class="mark-fail">✗</span></div>
      </div>
      <div class="legend-cols">
        <div>
          <h4>Tanks</h4>
          1. Daily Morning<br/>2. After Heavy Rains<br/>3. After Product Receipt<br/>4A. Before Product Release<br/>4B. Before Product Transfer
        </div>
        <div>
          <h4>Inlet / Outlet Filters</h4>
          4. Daily Morning (Inlet)<br/>5. After Product Receipt<br/>6. Daily Morning (Outlet)<br/>6A. Product Transfer Check
        </div>
        <div>
          <h4>Refuellers</h4>
          7. After Heavy Rains<br/>7A. After Vehicle Washing<br/>8. After Filling<br/>9. Shift Change
        </div>
        <div>
          <h4>Hydrant Dispensers / Ops</h4>
          10. Daily Morning<br/>11. Before Refueling (At Base)<br/>11A. While Refueling (Downstream)<br/>11B. After Refueling (Upstream)<br/>12. Before Unloading
        </div>
        <div>
          <h4>Tanker Discharge</h4>
          13. Pre-discharge Check<br/>14. Receiving Inlet Check
        </div>
      </div>
    </div>

    <div class="bottom-bar">
      <span>VELANA INTERNATIONAL AIRPORT — FUEL SERVICES</span>
      <span>MACL FMS • ASTM D1655 / JIG COMPLIANT</span>
      <span>FORM NO: O-003</span>
    </div>
  </div>
  </div>
  <script>
    window.addEventListener('load', () => setTimeout(() => window.print(), 300));
  </script>
</body>
</html>`;
}

export const qcPdfService = {
  printOm001(check: QcEquipmentCheck, language?: QcLanguageMode): boolean {
    const html = generateOm001PdfHtml(check, language);
    return openPrintDocument(
      html,
      buildQcPdfTitle(check.equipmentId, check.operationalDate, check.formNumber || 'OM-001')
    );
  },
  printO003I(logs: QcSamplingLog[], operationalDate: string, qcUnitReviewer?: string): boolean {
    const html = generateO003IPdfHtml(logs, operationalDate, qcUnitReviewer);
    return openPrintDocument(
      html,
      buildQcPdfTitle(getO003IEquipmentLabel(logs), operationalDate, 'O-003-I')
    );
  },
  printO003Monthly(
    equipmentId: string,
    monthKey: string,
    logs: QcSamplingLog[],
    operationalDate?: string
  ): boolean {
    const html = generateO003MonthlyPdfHtml(equipmentId, monthKey, logs, operationalDate);
    const fullDate = resolveO003FullDate(equipmentId, monthKey, logs, operationalDate);
    return openPrintDocument(html, buildQcPdfTitle(equipmentId, fullDate, 'O-003'));
  },
};
