import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, X, Loader2, AlertTriangle } from 'lucide-react';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title: string;
  detail: string;
  description?: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  title,
  detail,
  description = 'This action will remove the entry from the database and cannot be undone.',
  onCancel,
  onConfirm,
}) => {
  const [deleting, setDeleting] = useState(false);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    setDeleting(true);
    try {
      await onConfirm();
    } finally {
      setDeleting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={() => !deleting && onCancel()}
    >
      <div
        className="w-full max-w-md bg-surface border border-error/30 rounded-3xl shadow-premium overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-error/15 border border-error/30 flex items-center justify-center text-error shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-error">
                  Confirm Deletion
                </p>
                <h3 className="text-base font-black text-on-surface tracking-tight">
                  {title}
                </h3>
              </div>
            </div>
            <button
              type="button"
              disabled={deleting}
              onClick={onCancel}
              className="p-1.5 rounded-xl border border-outline text-on-surface-dim hover:text-on-surface hover:bg-surface-dim cursor-pointer disabled:opacity-50"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-2xl bg-error/5 border border-error/20 px-4 py-3 text-xs font-black text-on-surface">
            {detail}
          </div>

          <p className="text-xs text-on-surface-dim leading-relaxed">
            {description}
          </p>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={deleting}
              onClick={onCancel}
              className="px-4 py-2.5 rounded-xl border border-outline bg-surface-dim/50 hover:bg-surface-dim text-xs font-black uppercase tracking-wider text-on-surface-dim hover:text-on-surface transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirm}
              className="px-5 py-2.5 rounded-xl bg-error hover:bg-error/90 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-60"
            >
              {deleting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>{deleting ? 'Deleting...' : 'Delete'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
