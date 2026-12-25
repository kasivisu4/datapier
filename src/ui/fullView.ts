// One chart at the size of the window, in Explore or Brief, and back to the grid as it was. View state only: not a Tool,
// not undone, not in the layout and not in a shared link. Esc closes it before it does anything else.
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { Frame } from '../spec/arrange';

/** @guide arrange 35 One chart, full screen
 * To see one chart large, point at it and choose [[Expand this chart]]. It fills the window and is drawn again at that size. [[Exit full screen]], or Esc, puts it back where it was; nothing on the dashboard moves.
 */

interface FullView { tile: string | null; open: (tile: string) => void; close: () => void }

export const useFullView = create<FullView>((set) => ({
  tile: null,
  open: (tile) => set({ tile }),
  close: () => set({ tile: null }),
}));

/** Stop filling the window with a chart that is no longer on the page, so it doesn't fill it again when it is brought back. */
export function closeIfGone(shown: readonly string[], presenting: boolean) {
  const { tile, close } = useFullView.getState();
  if (tile && (presenting || !shown.includes(tile))) close();
}

/** The room around a chart at full screen, so its card stands clear of the window's edges. */
export const fullInset = (width: number) => (width < 640 ? 8 : 24);

/**
 * What a chart is drawn at when it fills the window: the card's width less its padding, and the plot's height less the
 * card's header (`chrome`) and the line of words under it. The plot's own margins stay as they were.
 */
export function fullFrame(view: { width: number; height: number }, chrome: number, frame: Frame, inset: number, under = 56): { width: number; frame: Frame } {
  const width = Math.max(160, Math.floor(view.width - 2 * inset - 34));
  const height = Math.max(frame.height, Math.floor(view.height - 2 * inset - chrome - under));
  return { width, frame: { ...frame, height } };
}

/**
 * Whether Esc should close the chart at full screen, and nothing else. Not while a dialog is over it, a menu in it is open,
 * or a box in it is being typed in: those take Esc first.
 */
export function takesEscape(e: Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'target'>, open: boolean, card: Element | null, doc: Pick<Document, 'querySelector'> = document): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || !open) return false;
  // The chart itself is marked as a dialog while it fills the window: only another one counts.
  if (doc.querySelector('dialog[open], [role="dialog"]:not([data-full])')) return false;
  if (card?.querySelector('[aria-expanded="true"]')) return false;
  const t = e.target as Element | null;
  if (t?.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor')) return false;
  return true;
}

const cardOf = (tile: string) => document.querySelector<HTMLElement>(`[data-tile="${CSS.escape(tile)}"]`);

/**
 * While `tile` fills the window: Esc closes it first, the page behind it doesn't scroll, the keyboard stays in it, and
 * focus goes back where it was when it closes. Returns the window's size, for drawing the chart again at that size.
 */
export function useFullScreen(tile: string | null): { width: number; height: number } {
  const [view, setView] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    if (!tile) return;
    const resize = () => setView({ width: window.innerWidth, height: window.innerHeight });
    resize();
    window.addEventListener('resize', resize);
    const was = document.activeElement as HTMLElement | null;
    // The page under it keeps its place, and doesn't scroll under the wheel.
    const locked: [HTMLElement, string][] = [];
    for (let el = cardOf(tile)?.parentElement; el; el = el.parentElement) {
      const y = getComputedStyle(el).overflowY;
      if (y === 'auto' || y === 'scroll') { locked.push([el, el.style.overflowY]); el.style.overflowY = 'hidden'; }
    }
    // Before anything else hears it: Esc here neither lets go of a chart nor leaves Focus mode.
    const onKey = (e: KeyboardEvent) => {
      if (!takesEscape(e, true, cardOf(tile))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      useFullView.getState().close();
    };
    // The keyboard stays on the chart. Menus and dialogs opened from it are its own.
    const onFocus = (e: FocusEvent) => {
      const card = cardOf(tile), t = e.target as Element | null;
      if (!card || !t || card.contains(t) || t.closest('dialog, [role="dialog"], .menu')) return;
      card.querySelector<HTMLElement>('[data-exit-full]')?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus);
    const first = requestAnimationFrame(() => cardOf(tile)?.querySelector<HTMLElement>('[data-exit-full]')?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(first);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus);
      for (const [el, y] of locked) el.style.overflowY = y;
      // Back to the expand button it was opened from, if it is still there.
      const back = cardOf(tile)?.querySelector<HTMLElement>('[data-expand]') ?? (was?.isConnected ? was : null);
      back?.focus({ preventScroll: true });
    };
  }, [tile]);
  return view;
}
