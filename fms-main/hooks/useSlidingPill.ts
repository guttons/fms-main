import { useLayoutEffect, useRef, useState } from 'react';

export interface SlidingPillStyle {
  left: number;
  width: number;
  opacity: number;
}

/**
 * Measures the active tab button inside a relative container and returns
 * inline positioning for a sliding pill indicator (matching EquipmentStatus).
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
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      setStyle({
        left: eRect.left - cRect.left + container.scrollLeft,
        width: eRect.width,
        opacity: 1,
      });
    };

    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, ...deps]);

  const setItemRef = (key: T) => (el: HTMLElement | null) => {
    itemRefs.current[String(key)] = el;
  };

  return { containerRef, setItemRef, style };
}
