import React, { useEffect, useRef, useState } from 'react';
import { QrCode, X } from 'lucide-react';
import { useOperationalData } from '../context/OperationalDataContext';
import { useNotification } from '../context/NotificationContext';
import { EquipmentStatus } from '../types';
import { EquipmentScanner } from './EquipmentScanner';
import { haptic } from '../utils/haptics';
import { getEquipmentHexColor } from '../utils/equipmentColors';
import {
  claimEquipment,
  releaseEquipment,
  parseEquipmentCode,
  resolveEquipment,
  getClaimedEquipmentId,
  subscribeEquipmentTakeover,
  useClaimedEquipmentId,
} from '../services/equipmentClaimService';

interface ButtonProps {
  user: { id: string; name: string };
  /** compact = icon-sized (headers / toolbars), full = labelled button */
  variant?: 'compact' | 'full';
  /** Render only the QR scan icon button (no claimed chip or release X) — ideal for picker modal headers */
  iconOnly?: boolean;
  /** Optional callback fired with the resolved equipment ID right after a successful scan */
  onClaimed?: (equipmentId: string) => void;
  className?: string;
}

/** Shared claim logic: validates the scanned code and claims the unit. Returns the claimed equipment ID or null. */
export const useEquipmentClaimAction = (user: { id: string; name: string }) => {
  const { equipment } = useOperationalData();
  const { notify } = useNotification();
  const lastRejectRef = useRef<{ code: string; t: number } | null>(null);

  return (raw: string): string | null => {
    const code = parseEquipmentCode(raw);
    const eq = resolveEquipment(code, equipment || []);
    if (!eq) {
      // Throttle repeated rejects while the camera keeps seeing the same QR
      const last = lastRejectRef.current;
      if (!last || last.code !== raw || Date.now() - last.t > 2500) {
        lastRejectRef.current = { code: raw, t: Date.now() };
        notify(code ? `Equipment "${code}" not found` : 'Not an FMS equipment QR code', 'error');
        haptic('WARNING');
      }
      return null;
    }
    if (!/^(RF|HD)/i.test(eq.id)) {
      const last = lastRejectRef.current;
      if (!last || last.code !== raw || Date.now() - last.t > 2500) {
        lastRejectRef.current = { code: raw, t: Date.now() };
        notify(`${eq.id} is not an Into-Plane unit (RF / HD only)`, 'error');
        haptic('WARNING');
      }
      return null;
    }
    if (eq.status === EquipmentStatus.MAINTENANCE || eq.status === EquipmentStatus.OUT_OF_SERVICE) {
      const last = lastRejectRef.current;
      if (!last || last.code !== raw || Date.now() - last.t > 2500) {
        lastRejectRef.current = { code: raw, t: Date.now() };
        notify(`${eq.id} is ${eq.status} and cannot be used`, 'error');
        haptic('WARNING');
      }
      return null;
    }
    claimEquipment(user, eq.id);
    notify(`${eq.id} selected – tracking with you`, 'success');
    haptic('SUCCESS');
    return eq.id;
  };
};

/** Scan / claimed-chip / release control. Drop it next to any equipment selector. */
export const EquipmentClaimButton: React.FC<ButtonProps> = ({ user, variant = 'full', iconOnly = false, onClaimed, className = '' }) => {
  const claimedId = useClaimedEquipmentId(user.id);
  const [open, setOpen] = useState(false);
  const handleCode = useEquipmentClaimAction(user);

  if (iconOnly) {
    return (
      <>
        <button
          type="button"
          onClick={() => { haptic('TAP'); setOpen(true); }}
          title="Scan equipment QR"
          className={`inline-flex items-center justify-center rounded-xl border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 transition-all active:scale-95 ${className || 'w-11 h-11'}`}
        >
          <QrCode className="w-5 h-5 shrink-0" />
        </button>
        <EquipmentScanner
          isOpen={open}
          onClose={() => setOpen(false)}
          onCode={(raw) => {
            const id = handleCode(raw);
            if (id) {
              setOpen(false);
              onClaimed?.(id);
              return true;
            }
            return false;
          }}
        />
      </>
    );
  }

  return (
    <>
      <div className={`inline-flex items-center gap-1.5 ${className}`}>
        <button
          type="button"
          onClick={() => { haptic('TAP'); setOpen(true); }}
          title={claimedId ? `Tracking with ${claimedId} – tap to change` : 'Scan equipment QR'}
          className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-lg border font-black uppercase tracking-widest transition-all active:scale-95 shadow-sm leading-none ${
            claimedId
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500 px-3 text-[12px]'
              : variant === 'compact'
              ? 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 w-9 px-0'
              : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 px-3 text-[11px]'
          }`}
        >
          <QrCode className="w-4 h-4 shrink-0" />
          {claimedId ? (
            <span style={{ color: getEquipmentHexColor(claimedId) }}>{claimedId}</span>
          ) : variant === 'full' ? (
            'Scan EQ'
          ) : null}
        </button>
        {claimedId && (
          <button
            type="button"
            onClick={() => { haptic('TAP'); releaseEquipment(user); }}
            title="Release equipment"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-outline/60 text-on-surface-dim hover:text-red-500 hover:bg-red-500/10 hover:border-red-500/30 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <EquipmentScanner
        isOpen={open}
        onClose={() => setOpen(false)}
        onCode={(raw) => {
          const id = handleCode(raw);
          if (id) {
            setOpen(false);
            onClaimed?.(id);
            return true;
          }
          return false;
        }}
      />
    </>
  );
};

/**
 * Headless handler for phone-camera QR scans (URL like /?eq=RF-04):
 * claims the unit as soon as the user is logged in and equipment data is loaded.
 * Does not navigate away – the unit is simply pre-selected for Into-Plane Ops.
 */
export const EquipmentDeepLinkHandler: React.FC<{ user: { id: string; name: string } | null }> = ({ user }) => {
  const { equipment } = useOperationalData();
  const { notify } = useNotification();
  const handleCode = useEquipmentClaimAction(user || { id: '', name: '' });

  // Exclusive ownership: if another staff member scans the unit we're holding, release it from us immediately
  useEffect(() => {
    if (!user?.id) return;
    return subscribeEquipmentTakeover((payload) => {
      if (payload.claimedById === user.id) return;
      const mine = getClaimedEquipmentId(user.id);
      if (mine && mine.toUpperCase() === payload.equipmentId.toUpperCase()) {
        releaseEquipment(user, { silent: true });
        notify(`${mine} reassigned to ${payload.claimedByName}`, 'info');
      }
    });
  }, [user, notify]);

  // Capture the param immediately (it may arrive before login finishes)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const eq = params.get('eq');
      if (eq) {
        sessionStorage.setItem('fms_pending_equipment_claim', eq);
        params.delete('eq');
        const qs = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    if (!user?.id || !equipment?.length) return;
    const pending = sessionStorage.getItem('fms_pending_equipment_claim');
    if (!pending) return;
    sessionStorage.removeItem('fms_pending_equipment_claim');
    handleCode(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, equipment]);

  return null;
};
