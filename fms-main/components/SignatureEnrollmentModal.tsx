import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PenTool, RotateCcw, ShieldCheck, X, Loader2 } from 'lucide-react';
import { staffSignatureService } from '../services/staffSignatureService';

interface Props {
  staffId: string;
  staffName: string;
  designation?: string;
  /** First-time enrolment (shows Skip) vs. re-sign from settings. */
  mode: 'enroll' | 'update';
  /** Existing signature, shown on the pad when updating. */
  initialSignature?: string | null;
  onClose: () => void;
  onSaved: (png: string) => void;
}

const W = 900;
const H = 320;
const INK = '#06b6d4'; // on-screen stroke, same as other signature pads
const PDF_INK = [11, 31, 77]; // recoloured to dark navy on export so it prints well on white

/** Crop transparent margins and scale to a max width so PDFs stay crisp & small. */
function exportTrimmed(canvas: HTMLCanvasElement): string | null {
  const ctx = canvas.getContext('2d')!;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (data[(y * canvas.width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const pad = 8;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(canvas.width - 1, maxX + pad); maxY = Math.min(canvas.height - 1, maxY + pad);
  const w = maxX - minX + 1, h = maxY - minY + 1;
  const out = document.createElement('canvas');
  const scale = Math.min(1, 600 / w);
  out.width = Math.round(w * scale); out.height = Math.round(h * scale);
  const octx = out.getContext('2d')!;
  octx.drawImage(canvas, minX, minY, w, h, 0, 0, out.width, out.height);
  const img = octx.getImageData(0, 0, out.width, out.height);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = PDF_INK[0]; img.data[i + 1] = PDF_INK[1]; img.data[i + 2] = PDF_INK[2];
  }
  octx.putImageData(img, 0, 0);
  return out.toDataURL('image/png');
}

export const SignatureEnrollmentModal: React.FC<Props> = ({ staffId, staffName, designation, mode, initialSignature, onClose, onSaved }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const strokes = useRef(0);
  const [hasInk, setHasInk] = useState(false);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    if (!initialSignature || !canvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const tmp = document.createElement('canvas');
      tmp.width = img.width; tmp.height = img.height;
      const t = tmp.getContext('2d')!;
      t.drawImage(img, 0, 0);
      const d = t.getImageData(0, 0, tmp.width, tmp.height);
      for (let i = 0; i < d.data.length; i += 4) { d.data[i] = 6; d.data[i + 1] = 182; d.data[i + 2] = 212; }
      t.putImageData(d, 0, 0);
      const sc = Math.min((W * 0.8) / img.width, (H * 0.7) / img.height);
      const w = img.width * sc, h = img.height * sc;
      canvas.getContext('2d')!.drawImage(tmp, (W - w) / 2, (H - h) / 2, w, h);
      strokes.current = 1;
      setHasInk(true);
    };
    img.src = initialSignature;
  }, [initialSignature]);

  const pos = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };

  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    canvasRef.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
    const ctx = canvasRef.current!.getContext('2d')!;
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(last.current.x, last.current.y, 1.6, 0, Math.PI * 2); ctx.fill();
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return;
    const ctx = canvasRef.current!.getContext('2d')!;
    const p = pos(e);
    ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y); ctx.stroke();
    last.current = p;
    if (!hasInk) setHasInk(true);
  };
  const up = () => { if (drawing.current) strokes.current++; drawing.current = false; last.current = null; };

  const clear = () => {
    canvasRef.current!.getContext('2d')!.clearRect(0, 0, W, H);
    strokes.current = 0; setHasInk(false); setError('');
  };

  const save = async () => {
    setError('');
    const png = exportTrimmed(canvasRef.current!);
    if (!png || strokes.current < 1) { setError('Please draw your signature first.'); return; }
    if (png.length < 1500) { setError('Signature looks too small. Please sign larger.'); return; }
    setSaving(true);
    const res = await staffSignatureService.save(staffId, png);
    setSaving(false);
    if (!res.success) { setError('Could not save signature. Check your connection and try again.'); return; }
    onSaved(png);
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-surface rounded-t-3xl sm:rounded-3xl border border-outline shadow-premium max-h-[95vh] overflow-y-auto">
        <div className="flex items-start justify-between p-5 border-b border-outline/30">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30"><PenTool className="w-5 h-5 text-cyan-400" /></div>
            <div>
              <h2 className="text-sm font-black uppercase tracking-widest text-on-surface">
                {mode === 'enroll' ? 'Set Up Your Digital Signature' : 'Update Your Digital Signature'}
              </h2>
              <p className="text-[11px] text-on-surface-dim mt-0.5">
                {staffName}{designation ? ` • ${designation}` : ''}
              </p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-surface-container-low cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-on-surface-dim leading-relaxed">
            Sign once. It is applied automatically to your jobs, logs and every PDF you generate. You can update it any time from Settings.
          </p>

          <div className="relative rounded-2xl border-2 border-dashed border-outline/60 bg-surface-container-lowest overflow-hidden transition-all hover:border-cyan-400/50">
            <canvas
              ref={canvasRef} width={W} height={H}
              className="w-full block select-none cursor-crosshair h-36 sm:h-44"
              style={{ touchAction: 'none' }}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
            />
            {!hasInk && (
              <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center text-center p-4">
                <PenTool className="w-6 h-6 text-cyan-400/30 mb-2" />
                <span className="text-[10px] sm:text-xs font-black uppercase tracking-widest text-on-surface-dim opacity-30">Sign Here Using Touch Screen or Mouse</span>
                <div className="w-3/4 border-b border-outline/30 mt-6" />
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button type="button" onClick={clear} disabled={!hasInk}
              className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[10px] font-black uppercase tracking-wider text-rose-400 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer">
              <RotateCcw className="w-3.5 h-3.5" /> Clear
            </button>
          </div>

          <label className="flex items-start gap-3 p-3 rounded-xl bg-surface-dim border border-outline/50 cursor-pointer">
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5 w-4 h-4 accent-cyan-500" />
            <span className="text-[11px] text-on-surface-dim leading-relaxed">
              <ShieldCheck className="inline w-3.5 h-3.5 text-emerald-400 mr-1 -mt-0.5" />
              I confirm this is my own signature and authorise MACL FMS to apply it to documents and records completed under my account. Every use is tied to my login.
            </span>
          </label>

          {error && <p className="text-xs font-semibold text-rose-400">{error}</p>}

          <div className="flex gap-3 justify-end pt-1">
            <button type="button" onClick={onClose} disabled={saving}
              className="px-4 py-3 rounded-xl text-[11px] font-black uppercase tracking-wider text-on-surface-dim hover:bg-surface-container-low cursor-pointer">
              {mode === 'enroll' ? 'Remind Me Later' : 'Cancel'}
            </button>
            <button type="button" onClick={save} disabled={!hasInk || !consent || saving}
              className="px-6 py-3 rounded-xl kinetic-gradient text-white shadow-premium text-[11px] font-black uppercase tracking-wider disabled:opacity-40 flex items-center gap-2 transition-all active:scale-95 cursor-pointer">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save Signature
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
