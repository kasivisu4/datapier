// Words placed on a chart by hand. They lie over the plot, by percent of the room it has, so they stay in it at any size.
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Note } from '../core/chartSpec';
import { cx } from './primitives';

export type Words = Extract<Note, { kind: 'text' }>;
type At = Pick<Words, 'x' | 'y'>;

const within = (v: number) => Math.min(100, Math.max(0, Math.round(v)));
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] };

/** `box`: the plot inside the chart, in pixels from its edges. Without `onMove` they can only be read. */
export function ChartWords({ words, box, onMove, onPick, onRemove }: { words: Words[]; box: { left: number; right: number; top: number; height: number }; onMove?: (w: Words, at: At) => void; onPick?: () => void; onRemove?: (w: Words) => void }) {
  if (!words.length) return null;
  return (
    <div data-words className="pointer-events-none absolute z-10" style={box}>
      {words.map((w, i) => <Placed key={`${i}|${w.text}|${w.x}|${w.y}`} w={w} onMove={onMove} onPick={onPick} onRemove={onRemove} />)}
    </div>
  );
}

function Placed({ w, onMove, onPick, onRemove }: { w: Words; onMove?: (w: Words, at: At) => void; onPick?: () => void; onRemove?: (w: Words) => void }) {
  const [at, setAt] = useState<At>({ x: w.x, y: w.y });
  const drag = useRef<{ x: number; y: number; from: At; room: { x: number; y: number }; moved: boolean } | null>(null);
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  // At 0% its left edge is on the plot's left edge, and at 100% its right edge on the right one: it never sticks out.
  const style = { left: `${at.x}%`, top: `${at.y}%`, transform: `translate(-${at.x}%, -${at.y}%)` };
  const look = 'absolute w-max max-w-[min(14rem,60%)] whitespace-pre-wrap break-words rounded-sm px-1 py-0.5 text-[13px] font-normal leading-[1.4] text-ink bg-panel/80';
  if (!onMove) return <p className={look} style={style}>{w.text}</p>;
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const own = e.currentTarget.getBoundingClientRect(), plot = e.currentTarget.parentElement!.getBoundingClientRect();
    drag.current = { x: e.clientX, y: e.clientY, from: at, room: { x: Math.max(1, plot.width - own.width), y: Math.max(1, plot.height - own.height) }, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.stopPropagation();
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 4) return;
    d.moved = true;
    setAt({ x: within(d.from.x + (100 * (e.clientX - d.x)) / d.room.x), y: within(d.from.y + (100 * (e.clientY - d.y)) / d.room.y) });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return onPick?.();
    if (at.x !== w.x || at.y !== w.y) onMove(w, at);
  };
  const key = (e: KeyboardEvent) => {
    const by = ARROWS[e.key];
    if (by) {
      e.preventDefault();
      const next = { x: within(at.x + by[0]), y: within(at.y + by[1]) };
      setAt(next);
      // One step for Undo, however often the key was pressed.
      clearTimeout(saving.current);
      saving.current = setTimeout(() => onMove(w, next), 600);
    } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick?.(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); clearTimeout(saving.current); onRemove?.(w); }
    else if (e.key === 'Escape' && drag.current) { drag.current = null; setAt({ x: w.x, y: w.y }); }
  };
  return (
    <button
      type="button" aria-label={`Text on the chart: ${w.text}`} title="Drag to move" style={style}
      className={cx(look, 'pointer-events-auto cursor-grab touch-none select-none text-left hover:bg-panel hover:ring-1 hover:ring-line active:cursor-grabbing active:bg-panel active:ring-1 active:ring-line focus-visible:ring-2 focus-visible:ring-accent')}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setAt({ x: w.x, y: w.y }); }} onKeyDown={key}
      onDoubleClick={(e) => e.stopPropagation()}
    >{w.text}</button>
  );
}
