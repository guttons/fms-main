import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, X, Keyboard } from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Receives the raw decoded text (URL / ID). Return true if accepted so the scanner closes. */
  onCode: (raw: string) => boolean | void;
}

let jsQrPromise: Promise<any> | null = null;
const loadJsQr = (): Promise<any> => {
  const w = window as any;
  if (w.jsQR) return Promise.resolve(w.jsQR);
  if (jsQrPromise) return jsQrPromise;
  jsQrPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/jsqr@1.4.0/dist/jsQR.js';
    s.onload = () => resolve(w.jsQR);
    s.onerror = () => { jsQrPromise = null; reject(new Error('jsQR load failed')); };
    document.head.appendChild(s);
  });
  return jsQrPromise;
};

/** Camera QR scanner (native BarcodeDetector, jsQR fallback for iOS) with manual ID entry. */
export const EquipmentScanner: React.FC<Props> = ({ isOpen, onClose, onCode }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [showManual, setShowManual] = useState(false);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!isOpen) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let raf = 0;
    setError(null);
    setShowManual(false);
    setManual('');

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera not available on this device/connection (needs HTTPS). Enter the ID manually.');
        setShowManual(true);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
        const video = videoRef.current!;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();

        const BD = (window as any).BarcodeDetector;
        let detector: any = null;
        if (BD) {
          try { detector = new BD({ formats: ['qr_code'] }); } catch { detector = null; }
        }
        let jsQR: any = null;
        if (!detector) jsQR = await loadJsQr();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true } as any) as CanvasRenderingContext2D;

        const tick = async () => {
          if (stopped) return;
          if (video.readyState >= 2 && video.videoWidth) {
            try {
              let text: string | null = null;
              if (detector) {
                const codes = await detector.detect(video);
                if (codes.length) text = codes[0].rawValue;
              } else if (jsQR) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                ctx.drawImage(video, 0, 0);
                const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const res = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
                if (res) text = res.data;
              }
              if (text) {
                const accepted = onCodeRef.current(text);
                if (accepted !== false) return; // closed by parent
              }
            } catch { /* keep scanning */ }
          }
          raf = window.setTimeout(tick, 180) as unknown as number;
        };
        tick();
      } catch (e: any) {
        setError(
          e?.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access for this site, or enter the ID manually.'
            : 'Could not start the camera. Enter the ID manually.'
        );
        setShowManual(true);
      }
    };
    start();

    return () => {
      stopped = true;
      window.clearTimeout(raf);
      stream?.getTracks().forEach(t => t.stop());
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-surface border border-outline rounded-[28px] w-full max-w-sm overflow-hidden shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-outline">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-primary" />
            <span className="text-[11px] font-black uppercase tracking-widest text-on-surface">Scan equipment QR</span>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl text-on-surface-dim hover:text-on-surface hover:bg-surface-dim">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative bg-black aspect-square">
          <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
          <div className="absolute inset-8 border-2 border-primary/80 rounded-2xl pointer-events-none" />
        </div>

        <div className="p-4 space-y-3">
          {error && <p className="text-[10px] font-bold text-amber-500">{error}</p>}
          {!error && (
            <p className="text-[10px] font-bold text-on-surface-dim text-center">
              Point the camera at the QR on the cab. The unit is selected for you automatically.
            </p>
          )}
          {showManual ? (
            <form
              className="flex gap-2"
              onSubmit={e => {
                e.preventDefault();
                if (manual.trim()) onCodeRef.current(manual.trim());
              }}
            >
              <input
                autoFocus
                value={manual}
                onChange={e => setManual(e.target.value)}
                placeholder="e.g. RF-04"
                className="flex-1 bg-surface-dim border border-outline rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-widest text-on-surface focus:border-primary outline-none"
              />
              <button type="submit" className="px-4 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-widest">
                Select
              </button>
            </form>
          ) : (
            <button
              onClick={() => setShowManual(true)}
              className="w-full flex items-center justify-center gap-2 py-2 text-[10px] font-black uppercase tracking-widest text-on-surface-dim hover:text-on-surface"
            >
              <Keyboard className="w-3.5 h-3.5" /> Enter ID manually
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
