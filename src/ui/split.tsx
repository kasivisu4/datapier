// How Brief's page is shared between the dashboard and the answers: how much they take, and the line between them to
// drag. Beside the dashboard when two columns fit, below it as a sheet on a narrow screen. The sizes are kept in this
// browser. The answers always take room of their own, never the charts'.
import { useState } from 'react';
import { clampShare, DEFAULT_SPLIT, readSplit, sideFor, type Side, type Split } from '../core/split';

const KEY = 'datapier.answers';

export function useSplit(width: number) {
  const [split, setSplit] = useState<Split>(() => readSplit(localStorage.getItem(KEY)));
  const save = (next: Split) => { localStorage.setItem(KEY, JSON.stringify(next)); setSplit(next); };
  const side = sideFor(width);
  return {
    side, share: split[side],
    resize: (share: number | null) => save({ ...split, [side]: share === null ? DEFAULT_SPLIT[side] : clampShare(side, share) }),
  };
}

/** A hairline to drag, or move with the arrow keys; its grip shows on hover, focus and while dragging. A double-click puts it back where it was at first. */
export function Divider({ side, share, resize }: { side: Side; share: number; resize: (share: number | null) => void }) {
  const right = side === 'right';
  const letGo = (e: React.PointerEvent<HTMLDivElement>) => { delete e.currentTarget.dataset.dragging; };
  return (
    <div
      role="separator" tabIndex={0} aria-label="Size of the answers" aria-orientation={right ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(share * 100)} aria-valuemin={Math.round(clampShare(side, 0) * 100)} aria-valuemax={Math.round(clampShare(side, 1) * 100)}
      title="Drag to resize. Double-click to reset" className="divider"
      onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.dataset.dragging = ''; } }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = e.currentTarget.parentElement!.getBoundingClientRect();
        resize(right ? (r.right - e.clientX) / r.width : (r.bottom - e.clientY) / r.height);
      }}
      onPointerUp={letGo} onLostPointerCapture={letGo}
      onDoubleClick={() => resize(null)}
      onKeyDown={(e) => {
        const by = e.key === (right ? 'ArrowLeft' : 'ArrowUp') ? 0.03 : e.key === (right ? 'ArrowRight' : 'ArrowDown') ? -0.03 : 0;
        if (!by) return;
        e.preventDefault();
        resize(share + by);
      }}
    >
      <span aria-hidden className="divider-grip" />
    </div>
  );
}
