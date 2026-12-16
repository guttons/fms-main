import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, QrCode, X } from 'lucide-react';
import { Equipment } from '../types';
import { buildEquipmentQrUrl } from '../services/equipmentClaimService';
import { escapeHtml } from '../utils/sanitize';

let qrLibPromise: Promise<any> | null = null;
const loadQrLib = (): Promise<any> => {
  const w = window as any;
  if (w.qrcode) return Promise.resolve(w.qrcode);
  if (qrLibPromise) return qrLibPromise;
  qrLibPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/qrcode-generator@1.4.4/qrcode.js';
    s.onload = () => resolve(w.qrcode);
    s.onerror = () => { qrLibPromise = null; reject(new Error('QR library failed to load')); };
    document.head.appendChild(s);
  });
  return qrLibPromise;
};

const makeQrSvg = (qrcode: any, text: string, cellSize = 4): string => {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize, margin: 2, scalable: true });
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  equipment: Equipment[];
}

/** Printable QR label sheet: one label per equipment unit (stick inside the cab). */
export const EquipmentQrLabels: React.FC<Props> = ({ isOpen, onClose, equipment }) => {
  const [lib, setLib] = useState<{ fn: any } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const units = useMemo(
    () => (equipment || [])
      .filter(e => /^(RF|HD)/i.test(e.id))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    [equipment]
  );

  useEffect(() => {
    if (!isOpen) return;
    loadQrLib()
      .then((fn) => {
        if (typeof fn !== 'function') throw new Error('QR library did not initialize');
        setLib({ fn });
      })
      .catch(e => setError(e.message));
  }, [isOpen]);

  if (!isOpen) return null;

  const labelsHtml = (items: Equipment[]) =>
    items.map(eq => `
      <div class="label">
        <div class="brand">MACL FUEL SERVICES</div>
        <div class="qr">${makeQrSvg(lib.fn, buildEquipmentQrUrl(eq.id), 6)}</div>
        <div class="id">${escapeHtml(eq.id)}</div>
        <div class="name">${escapeHtml(eq.name && eq.name !== eq.id ? eq.name : eq.type)}</div>
        <div class="hint">Scan with FMS app to select this unit</div>
      </div>`).join('');

  const print = (items: Equipment[]) => {
    if (!lib) return;
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) { setError('Pop-up blocked. Allow pop-ups to print labels.'); return; }
    w.document.write(`<!doctype html><html><head><title>Equipment QR labels</title><style>
      @page { size: A4; margin: 10mm; }
      body { font-family: Arial, Helvetica, sans-serif; margin: 0; }
      .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6mm; }
      .label { border: 2px solid #111; border-radius: 4mm; padding: 4mm; text-align: center; page-break-inside: avoid; }
      .brand { font-size: 8pt; font-weight: 800; letter-spacing: .15em; color: #444; }
      .qr svg { width: 48mm; height: 48mm; }
      .id { font-size: 26pt; font-weight: 900; letter-spacing: .06em; margin-top: 1mm; }
      .name { font-size: 9pt; color: #333; font-weight: 700; text-transform: uppercase; }
      .hint { font-size: 7pt; color: #666; margin-top: 1mm; }
    </style></head><body><div class="grid">${labelsHtml(items)}</div>
    <script>window.onload=function(){setTimeout(function(){window.print();},300);};<\/script></body></html>`);
    w.document.close();
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-surface border border-outline rounded-[28px] w-full max-w-3xl max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-outline">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-primary" />
            <div>
              <h3 className="text-sm font-black uppercase tracking-widest text-on-surface">Equipment QR labels</h3>
              <p className="text-[10px] font-bold text-on-surface-dim">Print and stick one inside each cab. Staff scan it to select &amp; track the unit.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={!lib}
              onClick={() => print(units)}
              className="flex items-center gap-2 px-4 py-2 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-widest disabled:opacity-40"
            >
              <Printer className="w-4 h-4" /> Print all ({units.length})
            </button>
            <button onClick={onClose} className="p-2 rounded-xl text-on-surface-dim hover:text-on-surface hover:bg-surface-dim">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto">
          {error && <p className="text-xs font-bold text-red-500 mb-3">{error}</p>}
          {!lib && !error && <p className="text-xs font-bold text-on-surface-dim">Loading QR generator…</p>}
          {lib && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {units.map(eq => (
                <div key={eq.id} className="border border-outline rounded-2xl p-3 text-center bg-white">
                  <div
                    className="w-full aspect-square [&>svg]:w-full [&>svg]:h-full"
                    dangerouslySetInnerHTML={{ __html: makeQrSvg(lib.fn, buildEquipmentQrUrl(eq.id), 4) }}
                  />
                  <div className="text-lg font-black tracking-wider text-black mt-1">{eq.id}</div>
                  <div className="text-[9px] font-bold uppercase text-neutral-600 truncate">{eq.name && eq.name !== eq.id ? eq.name : eq.type}</div>
                  <button onClick={() => print([eq])} className="mt-2 text-[9px] font-black uppercase tracking-widest text-primary hover:underline">
                    Print this label
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
