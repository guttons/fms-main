import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { StaffMember } from '../../types';
import { formatShortDesignation } from '../../services/assignmentLogsService';

interface StaffNameTooltipProps {
  staff?: StaffMember;
  fallback?: string;
  meta?: string;
  onClick?: () => void;
  className?: string;
  children: React.ReactNode;
}

const VIEWPORT_MARGIN = 12;
const TOOLTIP_GAP = 8;

export const StaffNameTooltip: React.FC<StaffNameTooltipProps> = ({
  staff,
  fallback,
  meta,
  onClick,
  className = '',
  children,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  const showTooltip = () => setOpen(true);
  const hideTooltip = () => {
    setOpen(false);
    setCoords((prev) => ({ ...prev, ready: false }));
  };

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !tooltipRef.current) return;
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const tipRect = tooltipRef.current.getBoundingClientRect();
    const tipW = tipRect.width;
    const tipH = tipRect.height;

    const rawLeft = triggerRect.left + triggerRect.width / 2 - tipW / 2;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(window.innerWidth - tipW - VIEWPORT_MARGIN, rawLeft)
    );

    const aboveTop = triggerRect.top - tipH - TOOLTIP_GAP;
    const belowTop = triggerRect.bottom + TOOLTIP_GAP;
    const top =
      aboveTop >= VIEWPORT_MARGIN
        ? aboveTop
        : Math.max(
            VIEWPORT_MARGIN,
            Math.min(window.innerHeight - tipH - VIEWPORT_MARGIN, belowTop)
          );

    setCoords({ top, left, ready: true });
  }, [open, staff, fallback, meta]);

  useEffect(() => {
    if (!open) return;
    const handleScrollOrResize = () => hideTooltip();
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  const fullName = staff?.name || fallback || 'Unknown';
  const rcNo = staff?.employeeId && staff.employeeId !== '-' ? staff.employeeId : undefined;
  const designation = staff ? formatShortDesignation(staff) : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={onClick}
        onMouseEnter={showTooltip}
        onMouseLeave={hideTooltip}
        onFocus={showTooltip}
        onBlur={hideTooltip}
        className={className}
      >
        {children}
      </button>

      {open &&
        createPortal(
          <div
            ref={tooltipRef}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              opacity: coords.ready ? 1 : 0,
            }}
            className="z-[9999] pointer-events-none w-max max-w-[min(280px,calc(100vw-24px))] rounded-2xl bg-surface/95 backdrop-blur-md border border-primary/35 shadow-2xl px-3.5 py-2.5 text-left transition-opacity duration-100"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black text-on-surface leading-tight">
                {fullName}
              </span>
              {rcNo && (
                <span className="px-1.5 py-0.5 rounded-md bg-primary/15 text-primary border border-primary/30 text-[9px] font-black font-mono shrink-0">
                  {rcNo}
                </span>
              )}
            </div>
            {(designation || meta) && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                {designation && (
                  <span className="font-bold text-on-surface-dim">{designation}</span>
                )}
                {designation && meta && (
                  <span className="text-on-surface-dim/40">•</span>
                )}
                {meta && (
                  <span className="font-black tone-text-sky uppercase tracking-wider text-[9px]">
                    {meta}
                  </span>
                )}
              </div>
            )}
            <div className="mt-1.5 pt-1 border-t border-outline/30 text-[9px] font-bold text-on-surface-dim/70 uppercase tracking-wider">
              Click for assignment history
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
