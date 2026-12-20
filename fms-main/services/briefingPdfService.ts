import {
  BriefingHandoverSigner,
  BriefingHandoverStatus,
  BriefingSnapshotData,
  CarriedForwardFlight,
  ShiftName,
} from '../types';
import { MACL_LOGO_BASE64 } from './maclLogoBase64';
import { escapeHtml } from '../utils/sanitize';
import { serverTimeService } from './serverTimeService';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// A4 Portrait at 200 DPI for crisp, dense single-page layout matching reference
const PAGE_W = 1654;
const PAGE_H = 2339;
const MX = 44;
const CW = PAGE_W - MX * 2;

const OFF_DUTY_STATUSES = new Set(['SL', 'FRL', 'UNFIT', 'OFF', 'AB']);

const NAVY = '#002046';
const SKY = '#0369a1';
const SKY_LIGHT = '#0ea5e9';
const SKY_TEXT = '#38bdf8';
const EMERALD = '#15803d';
const EMERALD_LIGHT = '#4ade80';
const AMBER = '#f59e0b';
const AMBER_DARK = '#b45309';
const AMBER_BG = '#fffbeb';
const SLATE_BG = '#f8fafc';
const BORDER = '#cbd5e1';
const BORDER_DARK = '#94a3b8';
const TEXT_MAIN = '#0f172a';
const TEXT_MUTED = '#475569';
const TEXT_LIGHT = '#64748b';
const RED = '#dc2626';

export interface BriefingPdfPayload {
  id: string;
  operationalDate: string;
  shift: ShiftName;
  previousShiftDate: string;
  previousShift: ShiftName;
  status: BriefingHandoverStatus;
  revision: number;
  outgoing?: BriefingHandoverSigner;
  incoming?: BriefingHandoverSigner;
  snapshot: BriefingSnapshotData;
  carriedForwardFlights?: CarriedForwardFlight[];
  pdfSha256?: string;
}

export interface GeneratedBriefingPdf {
  file: File;
  base64: string;
  bytes: Uint8Array;
  sha256: string;
  sizeBytes: number;
  pageCount: number;
  filename: string;
}

const SHIFT_PILL_STYLE: Record<ShiftName, { label: string; bg: string; fg: string }> = {
  Morning: { label: 'MORNING SHIFT', bg: AMBER, fg: '#ffffff' },
  Evening: { label: 'EVENING SHIFT', bg: SKY, fg: '#ffffff' },
  Night: { label: 'NIGHT SHIFT', bg: '#312e81', fg: '#ffffff' },
};

const STATUS_TAG_COLORS: Record<string, { bg: string; fg: string; border: string }> = {
  SL: { bg: '#fef3c7', fg: '#92400e', border: '#fcd34d' },
  FRL: { bg: '#cffafe', fg: '#155e75', border: '#67e8f9' },
  LATE: { bg: '#ffedd5', fg: '#9a3412', border: '#fdba74' },
  TRAIN: { bg: '#dbeafe', fg: '#1e40af', border: '#93c5fd' },
  CLASS: { bg: '#e0e7ff', fg: '#3730a3', border: '#a5b4fc' },
  OFF: { bg: '#f1f5f9', fg: '#475569', border: '#cbd5e1' },
  EXTRA: { bg: '#dcfce7', fg: '#166534', border: '#86efac' },
  EXTENDED: { bg: '#f3e8ff', fg: '#6b21a8', border: '#d8b4fe' },
  UNFIT: { bg: '#fee2e2', fg: '#991b1b', border: '#fca5a5' },
  AB: { bg: '#ffe4e6', fg: '#9f1239', border: '#fda4af' },
};

function sanitizeSignature(val?: string | null): string {
  if (!val || typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function formatDateDisplayShort(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const mon = MONTHS_SHORT[parseInt(m[2], 10) - 1] || m[2];
    return `${m[3]}-${mon}-${m[1].slice(-2)}`;
  }
  return dateStr;
}

function formatTimestampCompact(iso?: string | null): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      const mon = MONTHS_SHORT[p.month - 1] || '';
      return `${String(p.day).padStart(2, '0')}-${mon}-${String(p.year).slice(-2)} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
    }
  } catch { /* ignore */ }
  return String(iso);
}

function formatSignedStamp(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`;
    }
  } catch { /* ignore */ }
  return String(iso);
}

function getShortStaffName(snapshot: BriefingSnapshotData, id?: string | null): string {
  if (!id) return '—';
  const entry = snapshot.staffDirectory?.[id];
  if (!entry?.name) return id;
  return entry.name.toUpperCase();
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode.apply(null, Array.from(sub)));
  }
  return btoa(parts.join(''));
}

function base64ToUint8(base64: string): Uint8Array {
  const clean = base64.replace(/^data:application\/pdf;base64,/, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sha256FallbackHex(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const ror = (n: number, c: number) => (n >>> c) | (n << (32 - c));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = ror(w[j - 15], 7) ^ ror(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = ror(w[j - 2], 17) ^ ror(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
      const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch { /* fallback below */ }
  return sha256FallbackHex(bytes);
}

export function buildMultiPagePdfFromJpegPages(
  pages: Array<{ bytes: Uint8Array; width: number; height: number }>
): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const totalObjects = 2 + pages.length * 3;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);
  let currentOffset = 0;

  const pushStr = (str: string) => {
    const b = enc.encode(str);
    chunks.push(b);
    currentOffset += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    currentOffset += b.length;
  };

  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  offsets[1] = currentOffset;
  pushStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

  const pageKids = pages.map((_, i) => `${3 + i * 3} 0 R`);
  offsets[2] = currentOffset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageKids.join(' ')}] /Count ${pages.length} >>\nendobj\n`);

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageObjId = 3 + i * 3;
    const imgObjId = pageObjId + 1;
    const contentObjId = pageObjId + 2;

    offsets[pageObjId] = currentOffset;
    pushStr(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    offsets[imgObjId] = currentOffset;
    pushStr(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`
    );
    pushBytes(p.bytes);
    pushStr(`\nendstream\nendobj\n`);

    const contentStream = `q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = enc.encode(contentStream);
    offsets[contentObjId] = currentOffset;
    pushStr(`${contentObjId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
    pushBytes(contentBytes);
    pushStr(`\nendstream\nendobj\n`);
  }

  const xrefOffset = currentOffset;
  pushStr(`xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= totalObjects; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(currentOffset);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

function loadImage(src?: string | null): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const clean = String(text || '').replace(/\r/g, '');
  if (!clean.trim()) return [];
  const lines: string[] = [];
  for (const para of clean.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${cur} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        cur = test;
      } else {
        lines.push(cur);
        cur = words[i];
      }
    }
    lines.push(cur);
  }
  return lines;
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  const str = String(text || '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 0 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out + (out.length > 0 ? '…' : '');
}

function computeRosterStats(snapshot: BriefingSnapshotData, ids: string[]) {
  const cleanIds = (ids || []).filter(Boolean);
  let onDuty = 0;
  let att = 0;
  const attSet = new Set(snapshot.attendees || []);
  for (const id of cleanIds) {
    const isOnDuty = snapshot.dutyAttendance?.[id] === true;
    if (isOnDuty) {
      onDuty++;
    }
    if (attSet.has(id)) {
      att++;
    }
  }
  return { onDuty, total: cleanIds.length, att };
}

function buildAutoOngoingRows(payload: BriefingPdfPayload) {
  const { snapshot } = payload;
  const cfAll = [
    ...(payload.carriedForwardFlights || []),
    ...(snapshot.carriedForwardOut || []),
    ...(snapshot.carriedForwardIn || []),
  ];
  const fmtCategory = (cat: 'intl' | 'domestic' | 'adhoc', list: any[]) => {
    const entries = new Map<string, string>();
    // 1. Auto-include IN_PROGRESS flights
    (list || []).forEach((f: any) => {
      const st = String(f?.status || '').toUpperCase().replace('_', ' ');
      if (st === 'IN PROGRESS') {
        const key = String(f.flightNumber || '').replace(/\s+/g, '').toUpperCase();
        if (key) entries.set(key, `${f.flightNumber} (LIVE)`);
      }
    });
    // 2. Include Carried-Forward flights
    cfAll
      .filter((c) => c.category === cat)
      .forEach((c) => {
        const key = String(c.flightNumber || '').replace(/\s+/g, '').toUpperCase();
        if (key && !entries.has(key)) {
          entries.set(key, `${c.flightNumber}${c.revisedStd ? ` (${c.revisedStd})` : ' (CF)'}`);
        }
      });
    return entries.size > 0 ? Array.from(entries.values()).join(', ') : '—';
  };
  const vvipList = snapshot.vvipFlights || [];
  const vvipText =
    vvipList.length > 0
      ? vvipList
          .map(
            (v) =>
              `${v.flightNumber}${v.fuelCheckTime ? ` @${v.fuelCheckTime}` : ''}${v.vvipDetails ? ` — ${v.vvipDetails}` : ''}`
          )
          .join(' | ')
      : '—';

  return {
    rows: [
      { label: 'INT', value: fmtCategory('intl', snapshot.intlFlights || []), isVvip: false },
      { label: 'DOM', value: fmtCategory('domestic', snapshot.domesticFlights || []), isVvip: false },
      { label: 'ADHOC', value: fmtCategory('adhoc', snapshot.adhocFlights || []), isVvip: false },
      { label: 'VVIP', value: vvipText, isVvip: vvipList.length > 0 },
    ],
    activeCount:
      cfAll.length +
      [...(snapshot.intlFlights || []), ...(snapshot.domesticFlights || []), ...(snapshot.adhocFlights || [])].filter(
        (f: any) => String(f?.status || '').toUpperCase().replace('_', ' ') === 'IN PROGRESS'
      ).length +
      vvipList.length,
  };
}

function computeGlobalStats(snapshot: BriefingSnapshotData) {
  const all = Array.from(
    new Set([
      ...(snapshot.activeOfficers || []),
      ...(snapshot.activeOperators || []),
      ...(snapshot.hydrantOpsOfficers || []),
      ...(snapshot.dutySupervisors || []),
      ...(snapshot.shiftInCharges || []),
    ].filter(Boolean))
  );
  return computeRosterStats(snapshot, all);
}

/**
 * Renders the dense single-page (auto-paginating if overflowing) MACL FMS
 * INTO-PLANE SHIFT INFO / BRIEFING sheet matching the user's attached reference PDF.
 */
export async function renderBriefingPagesToCanvases(
  payload: BriefingPdfPayload
): Promise<HTMLCanvasElement[]> {
  const { snapshot } = payload;
  const [logoImg, outSigImg, inSigImg] = await Promise.all([
    loadImage(MACL_LOGO_BASE64),
    loadImage(sanitizeSignature(payload.outgoing?.signatureDataUrl)),
    loadImage(sanitizeSignature(payload.incoming?.signatureDataUrl)),
  ]);

  const makeCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, PAGE_W, PAGE_H);
    return { canvas, c };
  };

  const drawPanelHeader = (
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    rightText?: string,
    accentBarBg = NAVY
  ) => {
    roundedRect(c, x, y, w, h, 4);
    c.fillStyle = accentBarBg;
    c.fill();
    // Square bottom edges
    c.fillRect(x, y + h - 8, w, 8);

    c.fillStyle = '#ffffff';
    c.font = '800 13.5px "Segoe UI", Arial, sans-serif';
    c.textBaseline = 'middle';
    c.fillText(title.toUpperCase(), x + 12, y + h / 2 + 0.5);

    if (rightText) {
      c.textAlign = 'right';
      c.fillStyle = '#bae6fd';
      c.font = '700 11.5px "Segoe UI", Arial, sans-serif';
      c.fillText(rightText, x + w - 12, y + h / 2 + 0.5);
      c.textAlign = 'left';
    }
    c.textBaseline = 'alphabetic';
  };

  // Compute heights needed so we know cleanly when Briefing Points or Sign-Off need Page 2
  const { canvas: page1, c: ctx1 } = makeCanvas();
  const pages: HTMLCanvasElement[] = [page1];
  let curY = 28;

  // ── 1. HEADER ──
  const headerH = 92;
  const shiftStyle = SHIFT_PILL_STYLE[payload.shift];

  // Left: Shift badge pill + dates
  ctx1.font = '900 13px "Segoe UI", Arial, sans-serif';
  const pillW = Math.max(150, ctx1.measureText(shiftStyle.label).width + 26);
  roundedRect(ctx1, MX, curY + 4, pillW, 28, 6);
  ctx1.fillStyle = shiftStyle.bg;
  ctx1.fill();
  ctx1.fillStyle = shiftStyle.fg;
  ctx1.textAlign = 'center';
  ctx1.textBaseline = 'middle';
  ctx1.fillText(shiftStyle.label, MX + pillW / 2, curY + 18.5);
  ctx1.textAlign = 'left';
  ctx1.textBaseline = 'alphabetic';

  ctx1.fillStyle = TEXT_MUTED;
  ctx1.font = '600 13px "Segoe UI", Arial, sans-serif';
  ctx1.fillText(`Shift Date: `, MX, curY + 52);
  const sdW = ctx1.measureText('Shift Date: ').width;
  ctx1.fillStyle = TEXT_MAIN;
  ctx1.font = '800 13px "Segoe UI", Arial, sans-serif';
  ctx1.fillText(formatDateDisplayShort(payload.operationalDate), MX + sdW, curY + 52);

  ctx1.fillStyle = TEXT_LIGHT;
  ctx1.font = '600 11.5px "Segoe UI", Arial, sans-serif';
  ctx1.fillText(`Generated: ${formatTimestampCompact(serverTimeService.getServerIso())}`, MX, curY + 72);

  // Center Title
  ctx1.textAlign = 'center';
  ctx1.fillStyle = NAVY;
  ctx1.font = '900 29px "Segoe UI", Arial, sans-serif';
  ctx1.fillText('INTO-PLANE SHIFT INFO / BRIEFING', PAGE_W / 2, curY + 42);
  ctx1.fillStyle = SKY;
  ctx1.font = '800 13.5px "Segoe UI", Arial, sans-serif';
  ctx1.fillText('VELANA INTERNATIONAL AIRPORT  •  FUEL SERVICES', PAGE_W / 2, curY + 66);
  ctx1.textAlign = 'left';

  // Right: MACL Logo
  if (logoImg) {
    const scale = Math.min(188 / logoImg.width, 74 / logoImg.height);
    const dw = logoImg.width * scale;
    const dh = logoImg.height * scale;
    ctx1.drawImage(logoImg, PAGE_W - MX - dw, curY + (78 - dh) / 2, dw, dh);
  }

  curY += headerH;
  // Crisp Navy + Sky divider rules
  ctx1.fillStyle = NAVY;
  ctx1.fillRect(MX, curY, CW, 4);
  ctx1.fillStyle = SKY_LIGHT;
  ctx1.fillRect(MX, curY + 4, CW, 1.5);
  curY += 16;

  // ── 2. FULL-WIDTH ATTENDANCE BAR ──
  const gStats = computeGlobalStats(snapshot);
  const attBarH = 38;
  roundedRect(ctx1, MX, curY, CW, attBarH, 4);
  ctx1.fillStyle = NAVY;
  ctx1.fill();

  ctx1.textBaseline = 'middle';
  ctx1.fillStyle = '#ffffff';
  ctx1.font = '900 14.5px "Segoe UI", Arial, sans-serif';
  ctx1.fillText('SHIFT ATTENDANCE', MX + 16, curY + attBarH / 2 + 0.5);

  ctx1.textAlign = 'center';
  ctx1.fillStyle = '#cbd5e1';
  ctx1.font = '700 13.5px "Segoe UI", Arial, sans-serif';
  ctx1.fillText('Duty: ', PAGE_W / 2 - 22, curY + attBarH / 2 + 0.5);
  ctx1.fillStyle = SKY_TEXT;
  ctx1.font = '900 14.5px "Segoe UI", Arial, sans-serif';
  ctx1.fillText(`${gStats.onDuty} / ${gStats.total}`, PAGE_W / 2 + 30, curY + attBarH / 2 + 0.5);

  ctx1.textAlign = 'right';
  ctx1.fillStyle = '#cbd5e1';
  ctx1.font = '700 13.5px "Segoe UI", Arial, sans-serif';
  ctx1.fillText(`Att: `, PAGE_W - MX - 68, curY + attBarH / 2 + 0.5);
  ctx1.fillStyle = EMERALD_LIGHT;
  ctx1.font = '900 14.5px "Segoe UI", Arial, sans-serif';
  ctx1.fillText(`${gStats.att} / ${gStats.onDuty}`, PAGE_W - MX - 16, curY + attBarH / 2 + 0.5);
  ctx1.textAlign = 'left';
  ctx1.textBaseline = 'alphabetic';

  curY += attBarH + 14;

  // ── 3. THREE-COLUMN DENSE OPERATIONS GRID ──
  const gap = 14;
  const col1W = Math.round(CW * 0.345);
  const col2W = Math.round(CW * 0.35);
  const col3W = CW - col1W - col2W - gap * 2;
  const col1X = MX;
  const col2X = col1X + col1W + gap;
  const col3X = col2X + col2W + gap;
  const gridTopY = curY;

  const pHdrH = 30;
  const subHdrH = 22;

  // --- COLUMN 1: FLIGHTS (INTL, DOM, AD-HOC) ---
  let c1Y = gridTopY;
  const intlList = snapshot.intlFlights || [];
  const domList = snapshot.domesticFlights || [];
  const adhocList = snapshot.adhocFlights || [];

  const drawFlightTable = (
    title: string,
    rows: any[],
    cols: Array<{ label: string; width: number; align?: 'left' | 'center' | 'right' }>,
    getCells: (f: any) => string[],
    emptyLabel: string
  ) => {
    const fRowH = Math.min(25, Math.max(19, Math.floor(950 / Math.max(1, rows.length))));
    const blockH = pHdrH + subHdrH + Math.max(1, rows.length) * fRowH;

    roundedRect(ctx1, col1X, c1Y, col1W, blockH, 4);
    ctx1.fillStyle = '#ffffff';
    ctx1.fill();
    ctx1.strokeStyle = BORDER;
    ctx1.lineWidth = 1.2;
    ctx1.stroke();

    drawPanelHeader(ctx1, col1X, c1Y, col1W, pHdrH, title, String(rows.length));
    let ry = c1Y + pHdrH;

    // Column subheader
    ctx1.fillStyle = '#e0f2fe';
    ctx1.fillRect(col1X + 1, ry, col1W - 2, subHdrH);
    ctx1.strokeStyle = BORDER;
    ctx1.lineWidth = 0.8;
    ctx1.beginPath();
    ctx1.moveTo(col1X, ry + subHdrH);
    ctx1.lineTo(col1X + col1W, ry + subHdrH);
    ctx1.stroke();

    let cx = col1X;
    ctx1.fillStyle = NAVY;
    ctx1.font = '800 10.5px "Segoe UI", Arial, sans-serif';
    ctx1.textBaseline = 'middle';
    cols.forEach((col) => {
      ctx1.textAlign = col.align || 'left';
      const tx = col.align === 'right' ? cx + col.width - 8 : col.align === 'center' ? cx + col.width / 2 : cx + 8;
      ctx1.fillText(col.label, tx, ry + subHdrH / 2 + 0.5);
      cx += col.width;
    });
    ctx1.textAlign = 'left';
    ry += subHdrH;

    if (rows.length === 0) {
      ctx1.fillStyle = TEXT_LIGHT;
      ctx1.font = 'italic 11px "Segoe UI", Arial, sans-serif';
      ctx1.textBaseline = 'middle';
      ctx1.fillText(emptyLabel, col1X + 10, ry + fRowH / 2);
      ry += fRowH;
    } else {
      rows.forEach((f, idx) => {
        const isCF = Boolean(f.isCarriedForward);
        if (isCF) {
          ctx1.fillStyle = AMBER_BG;
          ctx1.fillRect(col1X + 1, ry, col1W - 2, fRowH);
        } else if (idx % 2 === 1) {
          ctx1.fillStyle = SLATE_BG;
          ctx1.fillRect(col1X + 1, ry, col1W - 2, fRowH);
        }
        ctx1.strokeStyle = '#e2e8f0';
        ctx1.lineWidth = 0.7;
        ctx1.beginPath();
        ctx1.moveTo(col1X, ry + fRowH);
        ctx1.lineTo(col1X + col1W, ry + fRowH);
        ctx1.stroke();

        const cells = getCells(f);
        let x2 = col1X;
        cols.forEach((col, ci) => {
          const val = cells[ci] || '—';
          ctx1.textAlign = col.align || 'left';
          const tx = col.align === 'right' ? x2 + col.width - 8 : col.align === 'center' ? x2 + col.width / 2 : x2 + 8;
          ctx1.font =
            ci === 0
              ? '800 11.5px "Segoe UI", Arial, sans-serif'
              : ci === cols.length - 1
              ? '800 11px "Segoe UI", Arial, sans-serif'
              : '600 11px "Segoe UI", Arial, sans-serif';
          ctx1.fillStyle =
            ci === 0 && isCF
              ? AMBER_DARK
              : ci === cols.length - 1
              ? NAVY
              : TEXT_MAIN;
          ctx1.textBaseline = 'middle';
          ctx1.fillText(truncateText(ctx1, val, col.width - 12), tx, ry + fRowH / 2 + 0.5);
          x2 += col.width;
        });
        ctx1.textAlign = 'left';
        ry += fRowH;
      });
    }
    ctx1.textBaseline = 'alphabetic';
    c1Y += blockH + 12;
  };

  const vvipKeySet = new Set(
    (snapshot.vvipFlights || []).map((v) => String(v.flightNumber || '').replace(/\s+/g, '').toUpperCase())
  );
  const isVvipFn = (fn?: string) =>
    Boolean(fn && vvipKeySet.has(String(fn).replace(/\s+/g, '').toUpperCase()));

  drawFlightTable(
    'INTERNATIONAL FLIGHTS',
    intlList,
    [
      { label: 'FLIGHT', width: Math.round(col1W * 0.36) },
      { label: 'STA / ETA', width: Math.round(col1W * 0.22), align: 'center' },
      { label: 'STD', width: Math.round(col1W * 0.2), align: 'center' },
      { label: 'STAND', width: col1W - Math.round(col1W * 0.36) - Math.round(col1W * 0.22) - Math.round(col1W * 0.2), align: 'right' },
    ],
    (f) => [
      `${f.flightNumber || '—'}${isVvipFn(f.flightNumber) ? ' [VVIP]' : f.isCarriedForward ? ' [CF]' : ''}`,
      f.eta && f.eta !== f.sta ? f.eta : f.sta || 'DEP',
      f.std || '--:--',
      f.stand || f.route || '—',
    ],
    'No international flights.'
  );

  drawFlightTable(
    'DOMESTIC FLIGHTS',
    domList,
    [
      { label: 'FLIGHT', width: Math.round(col1W * 0.68) },
      { label: 'STD', width: col1W - Math.round(col1W * 0.68), align: 'right' },
    ],
    (f) => [
      `${f.flightNumber || '—'}${isVvipFn(f.flightNumber) ? ' [VVIP]' : f.isCarriedForward ? ' [CF]' : ''}`,
      f.std || '--:--',
    ],
    'No domestic flights.'
  );

  if (adhocList.length > 0) {
    drawFlightTable(
      'AD-HOC FLIGHTS',
      adhocList,
      [
        { label: 'FLIGHT', width: Math.round(col1W * 0.38) },
        { label: 'TIME', width: Math.round(col1W * 0.24), align: 'center' },
        { label: 'DEST / C/O', width: col1W - Math.round(col1W * 0.38) - Math.round(col1W * 0.24), align: 'right' },
      ],
      (f) => [
        `${f.flightNumber || '—'}${f.isCarriedForward ? ' [CF]' : ''}`,
        f.std || '--:--',
        f.destination || f.co || f.route || '—',
      ],
      'No ad-hoc flights.'
    );
  }

  // --- COLUMN 2: PERSONNEL ROSTER CARDS ---
  let c2Y = gridTopY;
  const attSet = new Set(snapshot.attendees || []);

  const drawRosterCard = (title: string, ids: string[]) => {
    const cleanIds = (ids || []).filter(Boolean);
    const stats = computeRosterStats(snapshot, cleanIds);
    const rowH = 26;
    const blockH = pHdrH + Math.max(1, cleanIds.length) * rowH;

    roundedRect(ctx1, col2X, c2Y, col2W, blockH, 4);
    ctx1.fillStyle = '#ffffff';
    ctx1.fill();
    ctx1.strokeStyle = BORDER;
    ctx1.lineWidth = 1.2;
    ctx1.stroke();

    drawPanelHeader(
      ctx1,
      col2X,
      c2Y,
      col2W,
      pHdrH,
      title,
      `Duty ${stats.onDuty}/${stats.total} • Att ${stats.att}/${stats.onDuty}`
    );

    let ry = c2Y + pHdrH;
    if (cleanIds.length === 0) {
      ctx1.fillStyle = TEXT_LIGHT;
      ctx1.font = 'italic 11px "Segoe UI", Arial, sans-serif';
      ctx1.textBaseline = 'middle';
      ctx1.fillText('None assigned', col2X + 10, ry + rowH / 2);
      ctx1.textBaseline = 'alphabetic';
    } else {
      cleanIds.forEach((id, idx) => {
        const entry = snapshot.staffDirectory?.[id];
        const statusCode = String(snapshot.staffStatuses?.[id] || '').toUpperCase();
        const isOnDuty = snapshot.dutyAttendance?.[id] === true;
        const isOff = !isOnDuty;
        const isPresent = attSet.has(id);

        if (idx % 2 === 1) {
          ctx1.fillStyle = SLATE_BG;
          ctx1.fillRect(col2X + 1, ry, col2W - 2, rowH);
        }
        ctx1.strokeStyle = '#e2e8f0';
        ctx1.lineWidth = 0.7;
        ctx1.beginPath();
        ctx1.moveTo(col2X, ry + rowH);
        ctx1.lineTo(col2X + col2W, ry + rowH);
        ctx1.stroke();

        // Status tag slot
        const tagSlotX = col2X + 8;
        if (statusCode && STATUS_TAG_COLORS[statusCode]) {
          const tc = STATUS_TAG_COLORS[statusCode];
          roundedRect(ctx1, tagSlotX, ry + 5, 48, 16, 3);
          ctx1.fillStyle = tc.bg;
          ctx1.fill();
          ctx1.strokeStyle = tc.border;
          ctx1.lineWidth = 0.8;
          ctx1.stroke();
          ctx1.fillStyle = tc.fg;
          ctx1.font = '900 8.5px "Segoe UI", Arial, sans-serif';
          ctx1.textAlign = 'center';
          ctx1.textBaseline = 'middle';
          ctx1.fillText(statusCode, tagSlotX + 24, ry + 13.5);
          ctx1.textAlign = 'left';
        }

        // RC No (widened so A-10609 never wraps/clips)
        const rcX = col2X + 60;
        ctx1.fillStyle = TEXT_LIGHT;
        ctx1.font = '700 10.5px "Segoe UI", Arial, sans-serif';
        ctx1.textBaseline = 'middle';
        ctx1.fillText(truncateText(ctx1, entry?.employeeId || '—', 84), rcX, ry + rowH / 2 + 0.5);

        // Name
        const nameX = col2X + 148;
        ctx1.fillStyle = isOff ? '#94a3b8' : TEXT_MAIN;
        ctx1.font = '800 11.5px "Segoe UI", Arial, sans-serif';
        ctx1.fillText(
          truncateText(ctx1, (entry?.name || id).toUpperCase(), col2W - 210),
          nameX,
          ry + rowH / 2 + 0.5
        );

        // On-duty dot
        const dotX = col2X + col2W - 44;
        ctx1.beginPath();
        ctx1.arc(dotX, ry + rowH / 2, 5, 0, Math.PI * 2);
        if (isOff) {
          ctx1.strokeStyle = '#94a3b8';
          ctx1.lineWidth = 1.6;
          ctx1.stroke();
        } else {
          ctx1.fillStyle = '#16a34a';
          ctx1.fill();
        }

        // Attendance checkbox
        const chkX = col2X + col2W - 26;
        const chkY = ry + (rowH - 16) / 2;
        roundedRect(ctx1, chkX, chkY, 16, 16, 3);
        if (isPresent) {
          ctx1.fillStyle = NAVY;
          ctx1.fill();
          ctx1.strokeStyle = '#ffffff';
          ctx1.lineWidth = 2;
          ctx1.beginPath();
          ctx1.moveTo(chkX + 3.5, chkY + 8.5);
          ctx1.lineTo(chkX + 6.8, chkY + 11.8);
          ctx1.lineTo(chkX + 12.5, chkY + 4.8);
          ctx1.stroke();
        } else {
          ctx1.fillStyle = '#ffffff';
          ctx1.fill();
          ctx1.strokeStyle = BORDER_DARK;
          ctx1.lineWidth = 1.2;
          ctx1.stroke();
        }
        ctx1.textBaseline = 'alphabetic';
        ry += rowH;
      });
    }
    c2Y += blockH + 12;
  };

  drawRosterCard('OFFICERS', snapshot.activeOfficers);
  drawRosterCard('RF OPERATORS', snapshot.activeOperators);
  drawRosterCard('HYDRANT OPS', snapshot.hydrantOpsOfficers);
  drawRosterCard('SUPERVISORS', snapshot.dutySupervisors);
  drawRosterCard('SHIFT INCHARGES', snapshot.shiftInCharges);

  // --- COLUMN 3: EQUIPMENT, ASSIGNMENTS, ONGOING TASKS, REMARKS ---
  let c3Y = gridTopY;

  // Equipment Status
  const eqList = snapshot.equipmentSummary || [];
  const eqRowH = 24;
  const eqBlockH = pHdrH + Math.max(1, eqList.length) * eqRowH + 4;
  roundedRect(ctx1, col3X, c3Y, col3W, eqBlockH, 4);
  ctx1.fillStyle = '#ffffff';
  ctx1.fill();
  ctx1.strokeStyle = BORDER;
  ctx1.lineWidth = 1.2;
  ctx1.stroke();

  drawPanelHeader(ctx1, col3X, c3Y, col3W, pHdrH, 'EQUIPMENT STATUS', String(eqList.length));
  let ey = c3Y + pHdrH + 2;
  eqList.forEach((eq, idx) => {
    if (idx % 2 === 1) {
      ctx1.fillStyle = SLATE_BG;
      ctx1.fillRect(col3X + 1, ey, col3W - 2, eqRowH);
    }
    ctx1.strokeStyle = '#e2e8f0';
    ctx1.lineWidth = 0.7;
    ctx1.beginPath();
    ctx1.moveTo(col3X, ey + eqRowH);
    ctx1.lineTo(col3X + col3W, ey + eqRowH);
    ctx1.stroke();

    const stUpper = String(eq.status || '').toUpperCase();
    const isInService =
      stUpper === 'AVAILABLE' || stUpper === 'IN USE' || stUpper === 'REFUELLING';
    const needsDiesel = (snapshot.dieselNeeds || []).includes(eq.id);
    const dailyDone = (snapshot.dailyCompleted || []).includes(eq.id);

    ctx1.beginPath();
    ctx1.arc(col3X + 16, ey + eqRowH / 2, 4.5, 0, Math.PI * 2);
    ctx1.fillStyle = isInService ? '#16a34a' : RED;
    ctx1.fill();

    ctx1.textBaseline = 'middle';
    ctx1.fillStyle = TEXT_MAIN;
    ctx1.font = '800 11.5px "Segoe UI", Arial, sans-serif';
    ctx1.fillText(eq.id, col3X + 28, ey + eqRowH / 2 + 0.5);

    ctx1.textAlign = 'right';
    ctx1.fillStyle = isInService ? EMERALD : RED;
    ctx1.font = '800 10.5px "Segoe UI", Arial, sans-serif';
    const label = isInService
      ? `IN SERVICE${needsDiesel ? ' • D' : dailyDone ? ' ✓' : ''}`
      : stUpper || 'OUT OF SERVICE';
    ctx1.fillText(truncateText(ctx1, label, col3W - 118), col3X + col3W - 12, ey + eqRowH / 2 + 0.5);
    ctx1.textAlign = 'left';
    ctx1.textBaseline = 'alphabetic';
    ey += eqRowH;
  });
  c3Y += eqBlockH + 12;

  // Assignments
  const assignRows: Array<{ label: string; value: string }> = [];
  (snapshot.domesticTeams || []).forEach((t, i) => {
    const names = [t.op1, t.op2].filter(Boolean).map((id) => getShortStaffName(snapshot, id));
    if (names.length > 0) {
      assignRows.push({ label: `DOM ${i + 1}`, value: names.join(' / ') });
    }
  });
  if (snapshot.jetTransfer?.enabled && (snapshot.jetTransfer.op1 || snapshot.jetTransfer.op2)) {
    const jt = [snapshot.jetTransfer.op1, snapshot.jetTransfer.op2]
      .filter(Boolean)
      .map((id) => getShortStaffName(snapshot, id));
    assignRows.push({ label: 'JET TRF', value: jt.join(' / ') });
  }
  if (snapshot.stockAssignment?.staffId) {
    assignRows.push({
      label: 'STOCK',
      value: getShortStaffName(snapshot, snapshot.stockAssignment.staffId),
    });
  }
  if (assignRows.length === 0) {
    assignRows.push({ label: 'DOM 1', value: '—' });
  }

  const aRowH = 26;
  const aBlockH = pHdrH + assignRows.length * aRowH;
  roundedRect(ctx1, col3X, c3Y, col3W, aBlockH, 4);
  ctx1.fillStyle = '#ffffff';
  ctx1.fill();
  ctx1.strokeStyle = BORDER;
  ctx1.lineWidth = 1.2;
  ctx1.stroke();
  drawPanelHeader(ctx1, col3X, c3Y, col3W, pHdrH, 'ASSIGNMENTS');
  let ay = c3Y + pHdrH;
  assignRows.forEach((ar, idx) => {
    if (idx % 2 === 1) {
      ctx1.fillStyle = SLATE_BG;
      ctx1.fillRect(col3X + 1, ay, col3W - 2, aRowH);
    }
    ctx1.strokeStyle = '#e2e8f0';
    ctx1.lineWidth = 0.7;
    ctx1.beginPath();
    ctx1.moveTo(col3X, ay + aRowH);
    ctx1.lineTo(col3X + col3W, ay + aRowH);
    ctx1.stroke();
    ctx1.textBaseline = 'middle';
    ctx1.fillStyle = SKY;
    ctx1.font = '800 10.5px "Segoe UI", Arial, sans-serif';
    ctx1.fillText(ar.label, col3X + 10, ay + aRowH / 2 + 0.5);
    ctx1.fillStyle = TEXT_MAIN;
    ctx1.font = '700 10.5px "Segoe UI", Arial, sans-serif';
    ctx1.fillText(truncateText(ctx1, ar.value, col3W - 96), col3X + 86, ay + aRowH / 2 + 0.5);
    ctx1.textBaseline = 'alphabetic';
    ay += aRowH;
  });
  c3Y += aBlockH + 12;

  // Ongoing / Carried-Forward / VVIP Tasks (auto-generated)
  const ongoingBundle = buildAutoOngoingRows(payload);
  const ongoingRows = ongoingBundle.rows;
  const oRowH = 26;
  const oBlockH = pHdrH + ongoingRows.length * oRowH;
  roundedRect(ctx1, col3X, c3Y, col3W, oBlockH, 4);
  ctx1.fillStyle = '#ffffff';
  ctx1.fill();
  ctx1.strokeStyle = ongoingBundle.activeCount > 0 ? AMBER : BORDER;
  ctx1.lineWidth = 1.2;
  ctx1.stroke();
  drawPanelHeader(
    ctx1,
    col3X,
    c3Y,
    col3W,
    pHdrH,
    'ONGOING / CARRIED / VVIP',
    ongoingBundle.activeCount > 0 ? String(ongoingBundle.activeCount) : undefined,
    ongoingBundle.activeCount > 0 ? AMBER_DARK : NAVY
  );
  let oy = c3Y + pHdrH;
  ongoingRows.forEach((or, idx) => {
    if (or.isVvip) {
      ctx1.fillStyle = '#faf5ff';
      ctx1.fillRect(col3X + 1, oy, col3W - 2, oRowH);
    } else if (idx % 2 === 1) {
      ctx1.fillStyle = SLATE_BG;
      ctx1.fillRect(col3X + 1, oy, col3W - 2, oRowH);
    }
    ctx1.strokeStyle = '#e2e8f0';
    ctx1.lineWidth = 0.7;
    ctx1.beginPath();
    ctx1.moveTo(col3X, oy + oRowH);
    ctx1.lineTo(col3X + col3W, oy + oRowH);
    ctx1.stroke();
    ctx1.textBaseline = 'middle';
    ctx1.fillStyle = or.isVvip ? '#7e22ce' : TEXT_MUTED;
    ctx1.font = '800 10.5px "Segoe UI", Arial, sans-serif';
    ctx1.fillText(or.label, col3X + 10, oy + oRowH / 2 + 0.5);
    ctx1.fillStyle = or.value === '—' ? TEXT_LIGHT : or.isVvip ? '#6b21a8' : AMBER_DARK;
    ctx1.font = '700 10px "Segoe UI", Arial, sans-serif';
    ctx1.fillText(truncateText(ctx1, or.value, col3W - 86), col3X + 74, oy + oRowH / 2 + 0.5);
    ctx1.textBaseline = 'alphabetic';
    oy += oRowH;
  });
  c3Y += oBlockH + 12;

  // Remarks
  ctx1.font = '600 11.5px "Segoe UI", Arial, sans-serif';
  const remLines = wrapText(ctx1, snapshot.remarks?.trim() || '—', col3W - 24);
  const remBlockH = pHdrH + Math.max(46, remLines.length * 18 + 18);
  roundedRect(ctx1, col3X, c3Y, col3W, remBlockH, 4);
  ctx1.fillStyle = '#ffffff';
  ctx1.fill();
  ctx1.strokeStyle = BORDER;
  ctx1.lineWidth = 1.2;
  ctx1.stroke();
  drawPanelHeader(ctx1, col3X, c3Y, col3W, pHdrH, 'REMARKS');
  ctx1.fillStyle = TEXT_MAIN;
  ctx1.font = '600 11.5px "Segoe UI", Arial, sans-serif';
  remLines.forEach((ln, li) => {
    ctx1.fillText(ln, col3X + 12, c3Y + pHdrH + 22 + li * 18);
  });
  c3Y += remBlockH + 12;

  // Move Y past the tallest column
  curY = Math.max(c1Y, c2Y, c3Y) + 4;

  // ── 4. BRIEFING POINTS & SIGN-OFF (auto-flow to Page 2 if too tall) ──
  const points = snapshot.info || [];
  const signStripH = 148;
  const footerReserve = 52;

  const measureBriefingBlockH = () => {
    ctx1.font = '600 11.5px "Segoe UI", Arial, sans-serif';
    let h = pHdrH + 8;
    if (points.length === 0) return h + 28;
    points.forEach((pt) => {
      const lines = wrapText(ctx1, pt.text || '', CW - 66);
      h += Math.max(24, lines.length * 16 + 10);
    });
    return h + 4;
  };

  let drawCtx = ctx1;
  const bpH = measureBriefingBlockH();
  if (curY + bpH + signStripH + footerReserve > PAGE_H) {
    const p2 = makeCanvas();
    pages.push(p2.canvas);
    drawCtx = p2.c;
    curY = 36;
  }

  // Briefing Points full-width box
  roundedRect(drawCtx, MX, curY, CW, bpH, 4);
  drawCtx.fillStyle = '#ffffff';
  drawCtx.fill();
  drawCtx.strokeStyle = BORDER;
  drawCtx.lineWidth = 1.2;
  drawCtx.stroke();
  drawPanelHeader(drawCtx, MX, curY, CW, pHdrH, 'BRIEFING POINTS', String(points.length));

  let bpy = curY + pHdrH + 4;
  if (points.length === 0) {
    drawCtx.fillStyle = TEXT_LIGHT;
    drawCtx.font = 'italic 11.5px "Segoe UI", Arial, sans-serif';
    drawCtx.fillText('No briefing points recorded.', MX + 14, bpy + 18);
  } else {
    points.forEach((pt, idx) => {
      const isAlert = Boolean(pt.isHighAlert || pt.type === 'critical');
      drawCtx.font = isAlert
        ? '700 11.5px "Segoe UI", Arial, sans-serif'
        : '600 11.5px "Segoe UI", Arial, sans-serif';
      const lines = wrapText(drawCtx, pt.text || '', CW - 66);
      const rh = Math.max(24, lines.length * 16 + 10);

      if (isAlert) {
        drawCtx.fillStyle = AMBER_BG;
        drawCtx.fillRect(MX + 1, bpy, CW - 2, rh);
      } else if (idx % 2 === 1) {
        drawCtx.fillStyle = SLATE_BG;
        drawCtx.fillRect(MX + 1, bpy, CW - 2, rh);
      }

      // Number badge
      roundedRect(drawCtx, MX + 10, bpy + 4, 24, 17, 3);
      drawCtx.fillStyle = isAlert ? AMBER : NAVY;
      drawCtx.fill();
      drawCtx.fillStyle = '#ffffff';
      drawCtx.font = '900 10.5px "Segoe UI", Arial, sans-serif';
      drawCtx.textAlign = 'center';
      drawCtx.textBaseline = 'middle';
      drawCtx.fillText(String(idx + 1), MX + 22, bpy + 13);
      drawCtx.textAlign = 'left';
      drawCtx.textBaseline = 'alphabetic';

      drawCtx.fillStyle = isAlert ? '#92400e' : TEXT_MAIN;
      drawCtx.font = isAlert
        ? '700 11.5px "Segoe UI", Arial, sans-serif'
        : '600 11.5px "Segoe UI", Arial, sans-serif';
      lines.forEach((ln, li) => {
        drawCtx.fillText(ln, MX + 44, bpy + 17 + li * 16);
      });

      drawCtx.strokeStyle = '#e2e8f0';
      drawCtx.lineWidth = 0.7;
      drawCtx.beginPath();
      drawCtx.moveTo(MX, bpy + rh);
      drawCtx.lineTo(MX + CW, bpy + rh);
      drawCtx.stroke();

      bpy += rh;
    });
  }

  curY += bpH + 14;
  if (curY + signStripH + footerReserve > PAGE_H) {
    const pNext = makeCanvas();
    pages.push(pNext.canvas);
    drawCtx = pNext.c;
    curY = 36;
  }

  // ── 5. BOTTOM DUAL SIGN-OFF STRIP ──
  const boxGap = 16;
  const boxW = (CW - boxGap) / 2;
  const boxH = 138;

  const drawSignStripBox = (
    x: number,
    title: string,
    signer: BriefingHandoverSigner | undefined,
    sigImg: HTMLImageElement | null
  ) => {
    const isSigned = Boolean(signer);
    roundedRect(drawCtx, x, curY, boxW, boxH, 5);
    drawCtx.fillStyle = '#ffffff';
    drawCtx.fill();
    drawCtx.strokeStyle = isSigned ? EMERALD : BORDER_DARK;
    drawCtx.lineWidth = 1.6;
    drawCtx.stroke();

    // Header bar
    roundedRect(drawCtx, x, curY, boxW, 28, 5);
    drawCtx.fillStyle = isSigned ? EMERALD : '#475569';
    drawCtx.fill();
    drawCtx.fillRect(x, curY + 20, boxW, 8);

    drawCtx.textBaseline = 'middle';
    drawCtx.fillStyle = '#ffffff';
    drawCtx.font = '800 11.5px "Segoe UI", Arial, sans-serif';
    drawCtx.fillText(title, x + 12, curY + 14.5);

    drawCtx.textAlign = 'right';
    drawCtx.font = '800 10.5px "Segoe UI", Arial, sans-serif';
    drawCtx.fillStyle = isSigned ? '#dcfce7' : '#e2e8f0';
    drawCtx.fillText(
      isSigned ? `SIGNED OFF • ${formatSignedStamp(signer?.signedAt)}` : 'PENDING SIGN-OFF',
      x + boxW - 12,
      curY + 14.5
    );
    drawCtx.textAlign = 'left';
    drawCtx.textBaseline = 'alphabetic';

    // Centered Signature area
    const sigAreaY = curY + 34;
    const sigAreaH = 72;
    if (sigImg) {
      const scale = Math.min((boxW - 60) / sigImg.width, (sigAreaH - 8) / sigImg.height);
      const dw = sigImg.width * scale;
      const dh = sigImg.height * scale;
      drawCtx.drawImage(sigImg, x + (boxW - dw) / 2, sigAreaY + (sigAreaH - dh) / 2, dw, dh);
    } else if (!isSigned) {
      drawCtx.fillStyle = '#94a3b8';
      drawCtx.font = 'italic 12px "Segoe UI", Arial, sans-serif';
      drawCtx.textAlign = 'center';
      drawCtx.fillText('Awaiting Digital Signature', x + boxW / 2, sigAreaY + sigAreaH / 2 + 4);
      drawCtx.textAlign = 'left';
    }

    // Bottom name strip
    drawCtx.fillStyle = '#f1f5f9';
    drawCtx.fillRect(x + 1, curY + boxH - 30, boxW - 2, 29);
    drawCtx.strokeStyle = BORDER;
    drawCtx.lineWidth = 1;
    drawCtx.beginPath();
    drawCtx.moveTo(x, curY + boxH - 30);
    drawCtx.lineTo(x + boxW, curY + boxH - 30);
    drawCtx.stroke();

    drawCtx.textBaseline = 'middle';
    drawCtx.fillStyle = isSigned ? NAVY : TEXT_LIGHT;
    drawCtx.font = '900 14px "Segoe UI", Arial, sans-serif';
    drawCtx.fillText(
      truncateText(drawCtx, (signer?.name || 'PENDING').toUpperCase(), boxW - 140),
      x + 14,
      curY + boxH - 15
    );
    if (signer?.employeeId) {
      drawCtx.textAlign = 'right';
      drawCtx.fillStyle = TEXT_MUTED;
      drawCtx.font = '700 11.5px "Segoe UI", Arial, sans-serif';
      drawCtx.fillText(signer.employeeId, x + boxW - 14, curY + boxH - 15);
      drawCtx.textAlign = 'left';
    }
    drawCtx.textBaseline = 'alphabetic';
  };

  drawSignStripBox(MX, 'OUTGOING SHIFT INCHARGE', payload.outgoing, outSigImg);
  drawSignStripBox(MX + boxW + boxGap, 'INCOMING SHIFT INCHARGE', payload.incoming, inSigImg);

  // Stamp footer on every page
  pages.forEach((p, idx) => {
    const c = p.getContext('2d')!;
    c.fillStyle = '#94a3b8';
    c.font = '600 10.5px "Segoe UI", Arial, sans-serif';
    c.textAlign = 'center';
    c.fillText(
      'ITP-OPS • Maldives Airports Company Ltd • Into-Plane Operations',
      PAGE_W / 2,
      PAGE_H - 22
    );
    if (payload.pdfSha256) {
      c.textAlign = 'right';
      c.font = '600 9.5px "Segoe UI", Arial, sans-serif';
      c.fillText(`SHA: ${payload.pdfSha256.slice(0, 12)}…`, PAGE_W - MX, PAGE_H - 22);
    }
    if (pages.length > 1) {
      c.textAlign = 'left';
      c.fillText(`Page ${idx + 1} of ${pages.length}`, MX, PAGE_H - 22);
    }
    c.textAlign = 'left';
  });

  return pages;
}

export async function generateSignedBriefingPdf(
  payload: BriefingPdfPayload
): Promise<GeneratedBriefingPdf> {
  const canvases = await renderBriefingPagesToCanvases(payload);
  const jpegPages = canvases.map((canvas) => {
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const b64 = dataUrl.split(',')[1] || '';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return { bytes, width: canvas.width, height: canvas.height };
  });

  const pdfBytes = buildMultiPagePdfFromJpegPages(jpegPages);
  const sha256 = await computeSha256Hex(pdfBytes);
  const base64 = uint8ToBase64(pdfBytes);
  const safeId = `${payload.operationalDate}_${payload.shift}_Rev${payload.revision || 1}`.replace(
    /[^A-Za-z0-9_-]/g,
    '_'
  );
  const filename = `MACL_ShiftBriefing_${safeId}.pdf`;
  const pdfBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(pdfBuffer).set(pdfBytes);
  const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
  const file = new File([blob], filename, {
    type: 'application/pdf',
    lastModified: serverTimeService.getServerEpochMs(),
  });

  return {
    file,
    base64,
    bytes: pdfBytes,
    sha256,
    sizeBytes: pdfBytes.length,
    pageCount: canvases.length,
    filename,
  };
}

export function base64ToPdfBlob(base64: string): Blob {
  const bytes = base64ToUint8(base64);
  const pdfBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(pdfBuffer).set(bytes);
  return new Blob([pdfBuffer], { type: 'application/pdf' });
}

export function downloadPdfFromBase64(base64: string, filename: string): void {
  const blob = base64ToPdfBlob(base64);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'MACL_ShiftBriefing.pdf';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch { /* ignore */ }
  }, 1500);
}

export function openPdfPreviewFromBase64(base64: string, filename: string): boolean {
  const blob = base64ToPdfBlob(base64);
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    downloadPdfFromBase64(base64, filename);
    URL.revokeObjectURL(url);
    return false;
  }
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch { /* ignore */ }
  }, 60_000);
  return true;
}

/**
 * Generates printable A4 HTML version matching the exact same reference layout in MACL FMS style.
 */
export function generateBriefingPrintHtml(payload: BriefingPdfPayload): string {
  const { snapshot } = payload;
  const shiftStyle = SHIFT_PILL_STYLE[payload.shift];
  const gStats = computeGlobalStats(snapshot);
  const outSig = sanitizeSignature(payload.outgoing?.signatureDataUrl);
  const inSig = sanitizeSignature(payload.incoming?.signatureDataUrl);
  const attSet = new Set(snapshot.attendees || []);
  const vvipKeySet = new Set(
    (snapshot.vvipFlights || []).map((v) => String(v.flightNumber || '').replace(/\s+/g, '').toUpperCase())
  );
  const isVvipFn = (fn?: string) =>
    Boolean(fn && vvipKeySet.has(String(fn).replace(/\s+/g, '').toUpperCase()));
  const ongoingBundle = buildAutoOngoingRows(payload);

  const renderRosterHtml = (title: string, ids: string[]) => {
    const cleanIds = (ids || []).filter(Boolean);
    const stats = computeRosterStats(snapshot, cleanIds);
    const rows = cleanIds
      .map((id) => {
        const entry = snapshot.staffDirectory?.[id];
        const statusCode = String(snapshot.staffStatuses?.[id] || '').toUpperCase();
        const isOnDuty = snapshot.dutyAttendance?.[id] === true;
        const isOff = !isOnDuty;
        const isPresent = attSet.has(id);
        const tc = STATUS_TAG_COLORS[statusCode];
        return `<tr>
          <td class="st-tag">${statusCode && tc ? `<span style="background:${tc.bg};color:${tc.fg};border:1px solid ${tc.border};padding:0 3px;border-radius:2px;font-size:6.2px;font-weight:900;white-space:nowrap">${escapeHtml(statusCode)}</span>` : ''}</td>
          <td class="st-rc">${escapeHtml(entry?.employeeId || '—')}</td>
          <td class="st-name" style="color:${isOff ? '#94a3b8' : '#0f172a'}">${escapeHtml((entry?.name || id).toUpperCase())}</td>
          <td class="st-dot">${isOff ? '<span style="color:#94a3b8">○</span>' : '<span style="color:#16a34a">●</span>'}</td>
          <td class="st-chk">${isPresent ? '<span class="chk-on">✓</span>' : '<span class="chk-off"></span>'}</td>
        </tr>`;
      })
      .join('');
    return `<div class="panel">
      <div class="phdr"><span>${escapeHtml(title)}</span><span class="pright">Duty ${stats.onDuty}/${stats.total} • Att ${stats.att}/${stats.onDuty}</span></div>
      <table class="tbl">${rows || '<tr><td colspan="5" style="color:#64748b;font-style:italic">None assigned</td></tr>'}</table>
    </div>`;
  };

  const intlRows = (snapshot.intlFlights || [])
    .map(
      (f: any) => `<tr class="${isVvipFn(f.flightNumber) ? 'vvip-row' : f.isCarriedForward ? 'cf-row' : ''}">
        <td><strong>${escapeHtml(f.flightNumber || '—')}</strong>${isVvipFn(f.flightNumber) ? ' <span class="vvip-tag">VVIP</span>' : f.isCarriedForward ? ' <span class="cf-tag">CF</span>' : ''}</td>
        <td class="c">${escapeHtml(f.eta && f.eta !== f.sta ? f.eta : f.sta || 'DEP')}</td>
        <td class="c">${escapeHtml(f.std || '--:--')}</td>
        <td class="r"><strong>${escapeHtml(f.stand || f.route || '—')}</strong></td>
      </tr>`
    )
    .join('');

  const domRows = (snapshot.domesticFlights || [])
    .map(
      (f: any) => `<tr class="${isVvipFn(f.flightNumber) ? 'vvip-row' : f.isCarriedForward ? 'cf-row' : ''}">
        <td><strong>${escapeHtml(f.flightNumber || '—')}</strong>${isVvipFn(f.flightNumber) ? ' <span class="vvip-tag">VVIP</span>' : f.isCarriedForward ? ' <span class="cf-tag">CF</span>' : ''}</td>
        <td class="r"><strong>${escapeHtml(f.std || '--:--')}</strong></td>
      </tr>`
    )
    .join('');

  const eqRows = (snapshot.equipmentSummary || [])
    .map((eq) => {
      const st = String(eq.status || '').toUpperCase();
      const ok = st === 'AVAILABLE' || st === 'IN USE' || st === 'REFUELLING';
      return `<tr>
        <td style="width:12px;color:${ok ? '#16a34a' : '#dc2626'}">●</td>
        <td><strong>${escapeHtml(eq.id)}</strong></td>
        <td class="r" style="color:${ok ? '#15803d' : '#dc2626'};font-weight:800">${escapeHtml(ok ? 'IN SERVICE' : st)}</td>
      </tr>`;
    })
    .join('');

  const assignRows = (snapshot.domesticTeams || [])
    .map((t, i) => {
      const names = [t.op1, t.op2].filter(Boolean).map((id) => getShortStaffName(snapshot, id));
      return names.length ? `<tr><td style="color:#0369a1;font-weight:800;width:44px">DOM ${i + 1}</td><td><strong>${escapeHtml(names.join(' / '))}</strong></td></tr>` : '';
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>INTO-PLANE SHIFT INFO / BRIEFING — ${escapeHtml(payload.operationalDate)} ${escapeHtml(payload.shift)}</title>
  <style>
    @page { size: A4 portrait; margin: 6mm 7mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; font-size: 7.5px; color: #0f172a; margin: 0; background: #fff; }
    .toolbar { display: flex; justify-content: flex-end; gap: 8px; padding: 8px 12px; background: #0f172a; }
    .toolbar button { background: #0369a1; color: #fff; border: none; border-radius: 5px; padding: 6px 14px; font-weight: 800; cursor: pointer; }
    .hdr { display: flex; justify-content: space-between; align-items: center; padding-bottom: 6px; border-bottom: 3px solid #002046; margin-bottom: 6px; }
    .pill { display: inline-block; padding: 2px 10px; border-radius: 4px; font-weight: 900; font-size: 8.5px; letter-spacing: 0.04em; background: ${shiftStyle.bg}; color: ${shiftStyle.fg}; }
    .hdr-center { text-align: center; }
    .hdr-center h1 { margin: 0; font-size: 16px; color: #002046; font-weight: 900; letter-spacing: 0.03em; }
    .hdr-center .sub { font-size: 7.5px; color: #0369a1; font-weight: 800; letter-spacing: 0.1em; margin-top: 2px; }
    .hdr img { height: 38px; object-fit: contain; }
    .attbar { display: flex; justify-content: space-between; align-items: center; background: #002046; color: #fff; padding: 4px 10px; border-radius: 3px; font-weight: 900; font-size: 8.5px; margin-bottom: 7px; }
    .grid3 { display: grid; grid-template-columns: 1.05fr 1.08fr 0.92fr; gap: 7px; align-items: start; margin-bottom: 7px; }
    .panel { border: 1px solid #cbd5e1; border-radius: 3px; overflow: hidden; margin-bottom: 6px; }
    .phdr { display: flex; justify-content: space-between; align-items: center; background: #002046; color: #fff; padding: 3px 6px; font-weight: 800; font-size: 7.5px; letter-spacing: 0.04em; }
    .phdr.amber { background: #b45309; }
    .pright { color: #bae6fd; font-size: 6.8px; font-weight: 700; }
    table.tbl { width: 100%; border-collapse: collapse; }
    table.tbl th { background: #e0f2fe; color: #002046; font-size: 6.5px; font-weight: 800; padding: 2px 4px; text-align: left; border-bottom: 1px solid #cbd5e1; }
    table.tbl td { padding: 1.8px 4px; border-bottom: 0.6px solid #e2e8f0; vertical-align: middle; font-size: 7px; }
    table.tbl tr:nth-child(even) { background: #f8fafc; }
    .cf-row { background: #fffbeb !important; }
    .vvip-row { background: #faf5ff !important; }
    .cf-tag { background: #f59e0b; color: #fff; font-size: 5.8px; font-weight: 900; padding: 0 3px; border-radius: 2px; }
    .vvip-tag { background: #7e22ce; color: #fff; font-size: 5.8px; font-weight: 900; padding: 0 3px; border-radius: 2px; }
    .c { text-align: center !important; } .r { text-align: right !important; }
    .st-tag { width: 32px; white-space: nowrap; } .st-rc { width: 52px; color: #64748b; font-weight: 700; font-size: 6.4px; white-space: nowrap; }
    .st-name { font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .st-dot { width: 12px; text-align: center; } .st-chk { width: 14px; text-align: right; }
    .chk-on { display: inline-flex; width: 10px; height: 10px; background: #002046; color: #fff; border-radius: 2px; align-items: center; justify-content: center; font-size: 7px; font-weight: 900; }
    .chk-off { display: inline-block; width: 10px; height: 10px; border: 1px solid #94a3b8; border-radius: 2px; background: #fff; }
    .bp-row { display: flex; align-items: flex-start; gap: 6px; padding: 2.5px 6px; border-bottom: 0.6px solid #e2e8f0; }
    .bp-row.alert { background: #fffbeb; color: #92400e; font-weight: 700; }
    .bp-num { min-width: 14px; height: 13px; border-radius: 2px; background: #002046; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 6.5px; font-weight: 900; }
    .bp-num.alert { background: #f59e0b; }
    .sig-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; page-break-inside: avoid; }
    .sig-box { border: 1.3px solid #94a3b8; border-radius: 3px; overflow: hidden; }
    .sig-box.signed { border-color: #15803d; }
    .sig-hdr { display: flex; justify-content: space-between; background: #475569; color: #fff; padding: 3px 7px; font-weight: 800; font-size: 7.2px; }
    .sig-hdr.signed { background: #15803d; }
    .sig-area { height: 42px; display: flex; align-items: center; justify-content: center; background: #fff; }
    .sig-area img { max-height: 38px; max-width: 90%; object-fit: contain; }
    .sig-name { background: #f1f5f9; border-top: 1px solid #cbd5e1; padding: 3px 7px; display: flex; justify-content: space-between; font-weight: 900; font-size: 8px; color: #002046; }
    .footer { text-align: center; color: #94a3b8; font-size: 6.8px; margin-top: 6px; }
    @media print { .toolbar { display: none !important; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <button onclick="window.print()">Print / Save as PDF</button>
    <button style="background:#334155" onclick="window.close()">Close</button>
  </div>

  <div class="hdr">
    <div>
      <div class="pill">${escapeHtml(shiftStyle.label)}</div>
      <div style="margin-top:3px">Shift Date: <strong>${escapeHtml(formatDateDisplayShort(payload.operationalDate))}</strong></div>
      <div style="color:#64748b;font-size:6.8px">Generated: ${escapeHtml(formatTimestampCompact(serverTimeService.getServerIso()))}</div>
    </div>
    <div class="hdr-center">
      <h1>INTO-PLANE SHIFT INFO / BRIEFING</h1>
      <div class="sub">VELANA INTERNATIONAL AIRPORT • FUEL SERVICES</div>
    </div>
    <img src="${MACL_LOGO_BASE64}" alt="MACL" />
  </div>

  <div class="attbar">
    <span>SHIFT ATTENDANCE</span>
    <span>Duty: <span style="color:#38bdf8">${gStats.onDuty} / ${gStats.total}</span></span>
    <span>Att: <span style="color:#4ade80">${gStats.att} / ${gStats.onDuty}</span></span>
  </div>

  <div class="grid3">
    <div>
      <div class="panel">
        <div class="phdr"><span>INTERNATIONAL FLIGHTS</span><span class="pright">${(snapshot.intlFlights || []).length}</span></div>
        <table class="tbl">
          <thead><tr><th>FLIGHT</th><th class="c">STA/ETA</th><th class="c">STD</th><th class="r">STAND</th></tr></thead>
          <tbody>${intlRows || '<tr><td colspan="4" style="color:#64748b;font-style:italic">No international flights</td></tr>'}</tbody>
        </table>
      </div>
      <div class="panel">
        <div class="phdr"><span>DOMESTIC FLIGHTS</span><span class="pright">${(snapshot.domesticFlights || []).length}</span></div>
        <table class="tbl">
          <thead><tr><th>FLIGHT</th><th class="r">STD</th></tr></thead>
          <tbody>${domRows || '<tr><td colspan="2" style="color:#64748b;font-style:italic">No domestic flights</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div>
      ${renderRosterHtml('OFFICERS', snapshot.activeOfficers)}
      ${renderRosterHtml('RF OPERATORS', snapshot.activeOperators)}
      ${renderRosterHtml('HYDRANT OPS', snapshot.hydrantOpsOfficers)}
      ${renderRosterHtml('SUPERVISORS', snapshot.dutySupervisors)}
      ${renderRosterHtml('SHIFT INCHARGES', snapshot.shiftInCharges)}
    </div>

    <div>
      <div class="panel">
        <div class="phdr"><span>EQUIPMENT STATUS</span><span class="pright">${(snapshot.equipmentSummary || []).length}</span></div>
        <table class="tbl"><tbody>${eqRows}</tbody></table>
      </div>
      <div class="panel">
        <div class="phdr"><span>ASSIGNMENTS</span></div>
        <table class="tbl"><tbody>${assignRows || '<tr><td style="color:#64748b">—</td></tr>'}</tbody></table>
      </div>
      <div class="panel">
        <div class="phdr ${ongoingBundle.activeCount ? 'amber' : ''}"><span>ONGOING / CARRIED / VVIP</span><span class="pright">${ongoingBundle.activeCount || ''}</span></div>
        <table class="tbl"><tbody>
          ${ongoingBundle.rows
            .map(
              (r) => `<tr style="${r.isVvip ? 'background:#faf5ff' : ''}">
                <td style="width:42px;font-weight:800;color:${r.isVvip ? '#7e22ce' : '#475569'}">${escapeHtml(r.label)}</td>
                <td style="color:${r.value === '—' ? '#64748b' : r.isVvip ? '#6b21a8' : '#b45309'};font-weight:${r.value === '—' ? '400' : '700'}">${escapeHtml(r.value)}</td>
              </tr>`
            )
            .join('')}
        </tbody></table>
      </div>
      <div class="panel">
        <div class="phdr"><span>REMARKS</span></div>
        <div style="padding:4px 6px;min-height:28px;font-size:7px">${escapeHtml(snapshot.remarks?.trim() || '—')}</div>
      </div>
    </div>
  </div>

  <div class="panel">
    <div class="phdr"><span>BRIEFING POINTS</span><span class="pright">${(snapshot.info || []).length}</span></div>
    ${(snapshot.info || [])
      .map(
        (pt, i) => {
          const isAlert = Boolean(pt.isHighAlert || pt.type === 'critical');
          return `<div class="bp-row ${isAlert ? 'alert' : ''}"><span class="bp-num ${isAlert ? 'alert' : ''}">${i + 1}</span><span>${escapeHtml(pt.text)}</span></div>`;
        }
      )
      .join('')}
  </div>

  <div class="sig-grid">
    <div class="sig-box ${payload.outgoing ? 'signed' : ''}">
      <div class="sig-hdr ${payload.outgoing ? 'signed' : ''}">
        <span>OUTGOING SHIFT INCHARGE</span>
        <span>${payload.outgoing ? `SIGNED OFF • ${escapeHtml(formatSignedStamp(payload.outgoing.signedAt))}` : 'PENDING'}</span>
      </div>
      <div class="sig-area">${outSig ? `<img src="${outSig}" alt="Outgoing Signature" />` : '<span style="color:#94a3b8;font-style:italic">Awaiting Signature</span>'}</div>
      <div class="sig-name"><span>${escapeHtml((payload.outgoing?.name || 'PENDING').toUpperCase())}</span><span style="color:#475569;font-weight:700">${escapeHtml(payload.outgoing?.employeeId || '')}</span></div>
    </div>
    <div class="sig-box ${payload.incoming ? 'signed' : ''}">
      <div class="sig-hdr ${payload.incoming ? 'signed' : ''}">
        <span>INCOMING SHIFT INCHARGE</span>
        <span>${payload.incoming ? `SIGNED OFF • ${escapeHtml(formatSignedStamp(payload.incoming.signedAt))}` : 'PENDING'}</span>
      </div>
      <div class="sig-area">${inSig ? `<img src="${inSig}" alt="Incoming Signature" />` : '<span style="color:#94a3b8;font-style:italic">Awaiting Signature</span>'}</div>
      <div class="sig-name"><span>${escapeHtml((payload.incoming?.name || 'PENDING').toUpperCase())}</span><span style="color:#475569;font-weight:700">${escapeHtml(payload.incoming?.employeeId || '')}</span></div>
    </div>
  </div>

  <div class="footer">ITP-OPS • Maldives Airports Company Ltd • Into-Plane Operations</div>
</body>
</html>`;
}

export function openBriefingPrintView(payload: BriefingPdfPayload): boolean {
  const html = generateBriefingPrintHtml(payload);
  const win = window.open('', '_blank', 'width=1100,height=860');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.document.title = `MACL Shift Briefing — ${payload.operationalDate} ${payload.shift}`;
  return true;
}
