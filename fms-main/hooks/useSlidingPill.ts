import { useLayoutEffect, useRef, useState } from 'react';

export interface SlidingPillStyle {
  left: number;
  width: number;
  opacity: number;
}

/**
 * Measures the active tab button inside a relative container and returns
 * inline positioning for a sliding pill indicator (matching EquipmentStatus).
 * Uses offsetLeft/offsetWidth + ResizeObserver so lazy-loaded views, font loads,
 * and sidebar transitions always measure accurately on initial render.
 */
export function useSlidingPill<T extends string | number>(activeKey: T, deps: any[] = []) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLElement | null>>({});
  const [style, setStyle] = useState<SlidingPillStyle>({ left: 0, width: 0, opacity: 0 });

  useLayoutEffect(() => {
    const update = () => {
      const container = containerRef.current;
      const el = itemRefs.current[String(activeKey)];
      if (!container || !el) return;
      const width = el.offsetWidth;
      if (width <= 0) return;
      const left = el.offsetLeft;
      setStyle(prev =>
        prev.left === left && prev.width === width && prev.opacity === 1
          ? prev
          : { left, width, opacity: 1 }
      );
    };

    update();
    const raf = requestAnimationFrame(update);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update);
      if (containerRef.current) ro.observe(containerRef.current);
      const activeEl = itemRefs.current[String(activeKey)];
      if (activeEl) ro.observe(activeEl);
    }

    window.addEventListener('resize', update);
    if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
      (document as any).fonts.ready.then(update).catch(() => {});
    }

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, ...deps]);

  const setItemRef = (key: T) => (el: HTMLElement | null) => {
    itemRefs.current[String(key)] = el;
  };

  return { containerRef, setItemRef, style };
}
