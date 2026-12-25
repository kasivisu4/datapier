// How Brief's page is shared between the dashboard and the answers: which side they are on, how much they take, and the
// line between them to drag. Kept in this browser. The answers always take room of their own, never the charts'.
import { useState } from 'react';
import { clampShare, DEFAULT_SPLIT, readSplit, sideFor, type Side, type Split } from '../core/split';

const KEY = 'datapier.answers';

export function useSplit(width: number) {
  const [split, setSplit] = useState<Split>(() => readSplit(localStorage.getItem(KEY)));
  const save = (next: Split) => { localStorage.setItem(KEY, JSON.stringify(next)); setSplit(next); };
  const side = sideFor(split, width);
  return {
    side, share: split[side], /** Too narrow for two columns: they can only be below. */ fixed: side !== split.side,
    flip: () => save({ ...split, side: split.side === 'right' ? 'bottom' : 'right' }),
    resize: (share: number | null) => save({ ...split, [side]: share === null ? DEFAULT_SPLIT[side] : clampShare(side, share) }),
  };
}

/** Drag it, or use the arrow keys. A double-click puts it back where it was at first. */
export function Divider({ side, share, resize }: { side: Side; share: number; resize: (share: number | null) => void }) {
  const right = side === 'right';
  return (
    <div
      role="separator" tabIndex={0} aria-label="Size of the answers" aria-orientation={right ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(share * 100)} aria-valuemin={Math.round(clampShare(side, 0) * 100)} aria-valuemax={Math.round(clampShare(side, 1) * 100)}
      title="Drag to resize. Double-click to reset" className="divider"
      onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = e.currentTarget.parentElement!.getBoundingClientRect();
        resize(right ? (r.right - e.clientX) / r.width : (r.bottom - e.clientY) / r.height);
      }}
      onDoubleClick={() => resize(null)}
      onKeyDown={(e) => {
        const by = e.key === (right ? 'ArrowLeft' : 'ArrowUp') ? 0.03 : e.key === (right ? 'ArrowRight' : 'ArrowDown') ? -0.03 : 0;
        if (!by) return;
        e.preventDefault();
        resize(share + by);
      }}
    />
  );
}
