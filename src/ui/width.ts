import { useLayoutEffect, useState } from 'react';

/**
 * The live width of an element. A callback ref, so it starts measuring whenever the element appears;
 * an effect that ran once on mount missed elements rendered later (the dashboard appears after the build).
 */
export function useWidth<T extends HTMLElement>(before = 900) {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(before);
  useLayoutEffect(() => {
    if (!el) return;
    setWidth(el.clientWidth); // Before the first paint, so nothing is drawn at a guessed width.
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width] as const;
}
