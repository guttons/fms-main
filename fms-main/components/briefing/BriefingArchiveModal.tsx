import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  X,
  Download,
  Eye,
  FileCheck2,
  Clock,
  Search,
  RefreshCw,
  Loader2,
  Forward,
  CheckCircle2,
} from 'lucide-react';
import { ShiftBriefingHandoverRecord, ShiftName } from '../../types';
import { briefingHandoverService } from '../../services/briefingHandoverService';
import {
  downloadPdfFromBase64,
  openPdfPreviewFromBase64,
} from '../../services/briefingPdfService';
import { serverTimeService } from '../../services/serverTimeService';

interface BriefingArchiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  notify: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDateShort(dateStr: string): string {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return dateStr;
  return `${m[3]}-${MONTHS_SHORT[parseInt(m[2], 10) - 1] || m[2]}-${m[1]}`;
}

function formatMvt(iso?: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      return `${String(p.day).padStart(2, '0')}-${MONTHS_SHORT[p.month - 1]} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} MVT`;
    }
  } catch { /* ignore */ }
  return iso;
}

export const BriefingArchiveModal: React.FC<BriefingArchiveModalProps> = ({
  isOpen,
  onClose,
  notify,
}) => {
  const [records, setRecords] = useState<ShiftBriefingHandoverRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [shiftFilter, setShiftFilter] = useState<'ALL' | ShiftName>('ALL');
  const [search, setSearch] = useState('');
  const [busyPdfId, setBusyPdfId] = useState<string | null>(null);

  const loadArchive = async () => {
    setIsLoading(true);
    try {
      const list = await briefingHandoverService.listArchivedHandovers(
        80,
        shiftFilter === 'ALL' ? undefined : shiftFilter
      );
      setRecords(list);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void loadArchive();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, shiftFilter]);

  if (!isOpen) return null;

  const filtered = records.filter((rec) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (rec.operationalDate || '').toLowerCase().includes(q) ||
      (rec.shift || '').toLowerCase().includes(q) ||
      (rec.outgoing?.name || '').toLowerCase().includes(q) ||
      (rec.incoming?.name || '').toLowerCase().includes(q) ||
      (rec.pdfFilename || '').toLowerCase().includes(q) ||
      (rec.carriedForwardFlights || []).some((f) =>
        (f.flightNumber || '').toLowerCase().includes(q)
      )
    );
  });

  const handleOpenPdf = async (rec: ShiftBriefingHandoverRecord, mode: 'preview' | 'download') => {
    setBusyPdfId(rec.id);
    try {
      const pdf = await briefingHandoverService.getHandoverPdf(rec.id);
      if (!pdf?.pdfBase64) {
        notify('PDF binary was not found for this handover record.', 'warning');
        return;
      }
      if (mode === 'download') {
        downloadPdfFromBase64(pdf.pdfBase64, pdf.pdfFilename);
      } else {
        openPdfPreviewFromBase64(pdf.pdfBase64, pdf.pdfFilename);
      }
    } finally {
      setBusyPdfId(null);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5">
      <div
        className="absolute inset-0 bg-surface-lowest/75 backdrop-blur-md"
        onClick={onClose}
      />
      <div className="card-premium p-5 sm:p-7 max-w-4xl w-full max-h-[90dvh] flex flex-col relative z-10 border border-outline shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-outline pb-4 shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="p-3 rounded-2xl badge-custom-primary">
              <Archive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black uppercase tracking-wider text-on-surface">
                Signed Shift Briefing PDF Archive
              </h2>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-65 mt-0.5">
                Official shift handover records and archived PDF briefing sheets stored in the database
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadArchive}
              disabled={isLoading}
              className="p-2 rounded-lg hover:bg-surface-container border border-outline/60 text-on-surface-dim cursor-pointer"
              title="Refresh archive"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-surface-container border border-outline/60 text-on-surface-dim cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-on-surface-dim opacity-50 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by date, duty in-charge, or carried-forward flight..."
              className="w-full pl-10 pr-3.5 py-2 rounded-xl bg-surface-dim border border-outline text-xs font-semibold text-on-surface outline-none focus:border-primary"
            />
          </div>
          <div className="flex items-center gap-1.5 bg-surface-dim p-1 rounded-xl border border-outline">
            {(['ALL', 'Morning', 'Evening', 'Night'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setShiftFilter(s)}
                className={`px-3 py-1.5 rounded-lg text-[9.5px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                  shiftFilter === s
                    ? 'kinetic-gradient text-white shadow-sm'
                    : 'text-on-surface-dim hover:text-on-surface'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 space-y-3 custom-scrollbar">
          {isLoading && records.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-on-surface-dim opacity-60">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <span className="text-xs font-black uppercase tracking-wider">Loading Archive...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center border border-dashed border-outline rounded-2xl text-xs font-bold text-on-surface-dim opacity-55">
              No shift handover records found yet. Once Duty In-Charges sign off a shift handover, the signed PDF will appear here.
            </div>
          ) : (
            filtered.map((rec) => {
              const isSigned = rec.status === 'SIGNED';
              const isBusy = busyPdfId === rec.id;
              return (
                <div
                  key={rec.id}
                  className={`rounded-2xl border p-4 space-y-3 transition-all ${
                    isSigned
                      ? 'bg-emerald-500/5 border-emerald-500/30'
                      : 'bg-surface-dim border-outline'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-on-surface">
                        {formatDateShort(rec.operationalDate)} • {rec.shift.toUpperCase()} SHIFT
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[8.5px] font-black uppercase tracking-wider border ${
                          isSigned
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                        }`}
                      >
                        {isSigned ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {rec.status.replace(/_/g, ' ')} • REV {rec.revision || 1}
                      </span>
                      {(rec.carriedForwardFlights?.length || 0) > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[8.5px] font-black uppercase bg-amber-500/10 text-amber-400 border border-amber-500/30">
                          <Forward className="w-3 h-3" />
                          {rec.carriedForwardFlights.length} Carried Forward
                        </span>
                      )}
                    </div>

                    {isSigned && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenPdf(rec, 'preview')}
                          className="px-3 py-1.5 rounded-xl bg-surface hover:bg-surface-container border border-outline text-on-surface text-[9.5px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenPdf(rec, 'download')}
                          className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[9.5px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>PDF</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[10px]">
                    <div className="bg-surface px-3 py-2 rounded-xl border border-outline/60">
                      <div className="text-[8.5px] font-black uppercase tracking-widest opacity-55">
                        Outgoing In-Charge ({rec.previousShift})
                      </div>
                      <div className="font-bold text-on-surface mt-0.5">
                        {rec.outgoing?.name || 'Pending'}
                        {rec.outgoing?.employeeId ? ` (${rec.outgoing.employeeId})` : ''}
                      </div>
                      <div className="text-[9px] text-on-surface-dim opacity-60">
                        {formatMvt(rec.outgoing?.signedAt)}
                      </div>
                    </div>

                    <div className="bg-surface px-3 py-2 rounded-xl border border-outline/60">
                      <div className="text-[8.5px] font-black uppercase tracking-widest opacity-55">
                        Incoming In-Charge ({rec.shift})
                      </div>
                      <div className="font-bold text-on-surface mt-0.5">
                        {rec.incoming?.name || 'Pending'}
                        {rec.incoming?.employeeId ? ` (${rec.incoming.employeeId})` : ''}
                      </div>
                      <div className="text-[9px] text-on-surface-dim opacity-60">
                        {formatMvt(rec.incoming?.signedAt)}
                      </div>
                    </div>
                  </div>

                  {rec.pdfFilename && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[9.5px] font-mono text-on-surface-dim opacity-65">
                      <span className="inline-flex items-center gap-1">
                        <FileCheck2 className="w-3.5 h-3.5 text-emerald-400" />
                        {rec.pdfFilename}
                      </span>
                      {rec.pdfSizeBytes && (
                        <span>• {Math.max(1, Math.round(rec.pdfSizeBytes / 1024))} KB</span>
                      )}
                      {rec.pdfSha256 && <span>• SHA-256: {rec.pdfSha256.slice(0, 16)}…</span>}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
