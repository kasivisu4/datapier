import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { boxOf, COLUMNS, endOf, fillHole, GAP, gridFor, holesIn, oneColumn, percentOf, pullBottom, pullSide, put, ROW, sameGrid, setColumns, sharesEdge, splits, toBottom, toIndex, type Box, type Cell, type Grid, type Hole, type Side, type Slot } from '../spec/arrange';
import { run } from '../tools';
import { cx } from './primitives';

/** A press becomes a drag after this many pixels, so a click on a title still works. */
const START = 6;
/** After the charts make room, the pointer must travel this far before they move again: no flicker at a border. */
const SETTLE = 14;
/** Near the top or bottom of the scrolling panel, it scrolls. The prompt bar covers the bottom. */
const EDGE = { top: 60, bottom: 130 };
/** The lifted card is drawn at most this wide, so it doesn't hide where it is going. */
const LIFTED = 230;
/** One row of the grid on the page, in pixels. */
const STEP = ROW + GAP;

type Point = { x: number; y: number };
type Gesture = { kind: 'move' | 'width' | 'height' | 'both'; id: string; label?: string };

/** Follow one press until it ends. `done(true)` is a release; false is Esc, a lost pointer or leaving the page. */
function follow(e: ReactPointerEvent, o: { cursor: string; after: number; start?: () => void; move: (p: Point) => void; done: (kept: boolean) => void }): () => void {
  const from = { x: e.clientX, y: e.clientY };
  const pointer = e.pointerId;
  let moving = false;
  const stop = (kept: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    document.body.style.removeProperty('user-select');
    document.documentElement.style.removeProperty('--drag-cursor');
    document.documentElement.classList.remove('dragging');
    if (moving && kept) {
      // The release also clicks what it started on; that click isn't meant.
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true));
    }
    o.done(moving && kept);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointer) return;
    const p = { x: ev.clientX, y: ev.clientY };
    if (!moving) {
      if (Math.hypot(p.x - from.x, p.y - from.y) < o.after) return;
      moving = true;
      document.body.style.userSelect = 'none';
      document.documentElement.style.setProperty('--drag-cursor', o.cursor);
      document.documentElement.classList.add('dragging');
      o.start?.();
    }
    o.move(p);
  };
  const up = (ev: PointerEvent) => { if (ev.pointerId === pointer) { if (moving) move(ev); stop(true); } };
  const cancel = () => stop(false);
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); stop(false); } };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
  return cancel;
}

const scrollerOf = (el: HTMLElement | null) => {
  while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
  return el;
};

/** What letting go here does, in a few words beside the pointer. */
const WORDS: Record<Side, string> = { above: 'Put above', below: 'Put below', left: 'Put beside', right: 'Put beside', swap: 'Trade places' };

const inside = (b: Box, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

/** @guide arrange 10 Resize
 * Pull the right edge, the bottom edge or the corner. With the keyboard, move to an edge and use the arrow keys.
 */

/** @guide arrange 20 Move
 * Drag a chart by its header. An outline shows where it will land: beside, above or below another chart, or in an empty space. Drop it on the middle of another chart and the two trade places.
 */

/**
 * Moving and resizing Tiles by hand. A gesture makes a new Grid on every move, and the dashboard draws it
 * (`setPreview`), so what is on screen while dragging is the result. Letting go is one Tool call, so one Undo;
 * Esc puts everything back.
 */
export function useArranging(o: { slots: Slot[]; cells: Cell[]; width: number; setPreview: (g: Grid | null) => void }) {
  const grid = useRef<HTMLDivElement>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const now = useRef(o);
  now.current = o;
  useEffect(() => () => stop.current?.(), []);

  const single = oneColumn(o.width);
  /** Every Tile where it is on screen, at the height it has there. */
  const shown = (): Grid => now.current.cells.map((c) => ({ id: c.id, ...c.box }));

  const save = (g: Grid) => run('layout.grid', { tiles: g.map((t) => ({ tile: t.id, x: t.x, y: t.y, w: t.w, h: t.auto ? 0 : t.h })) });
  const commit = (from: Grid, to: Grid, tile: string) => {
    const { width, slots, setPreview } = now.current;
    if (sameGrid(from, to) && !to.some((t) => t.auto)) return setPreview(null);
    const done = () => {
      if (!oneColumn(width)) return save(to);
      // In one column only the order or one height changes; the places kept for a wider window stay.
      const wide = gridFor(slots, 1200), order = (g: Grid) => g.map((t) => t.id), mine = boxOf(to, tile)!;
      return save(order(from).join() === order(to).join() ? pullBottom(wide, tile, mine.h).map((t) => (t.id === tile && mine.auto ? { ...t, auto: true } : t)) : toIndex(wide, tile, order(to).indexOf(tile)));
    };
    void Promise.resolve(done()).finally(() => now.current.setPreview(null));
  };

  const places = () => new Map([...(grid.current?.querySelectorAll<HTMLElement>(':scope > [data-tile]') ?? [])].map((el) =>
    // Layout positions, not where an animation has got to.
    [el.dataset.tile!, { left: el.offsetLeft, top: el.offsetTop }]));

  const grab = (id: string) => (e: ReactPointerEvent) => {
    if (e.button !== 0 || stop.current) return;
    // A finger on the title scrolls the page; only the handle drags.
    if (e.pointerType === 'touch' && !(e.target as Element).closest('[data-grip]')) return;
    const card = (e.currentTarget as Element).closest<HTMLElement>('[data-tile]')!;
    const start = shown();
    const r = card.getBoundingClientRect();
    const scale = Math.min(1, LIFTED / r.width);
    const hold = { x: (e.clientX - r.left) * scale, y: (e.clientY - r.top) * scale };
    const scroller = scrollerOf(grid.current);
    let plan = start;
    let at: Point = { x: e.clientX, y: e.clientY };
    let changedAt: Point | null = null;
    let lifted: HTMLElement | null = null;
    let says: HTMLElement | null = null;
    let frame = 0;

    /**
     * Where a point on a card means, from its middle (-0.5 to 0.5): the middle trades places, the left and right parts
     * go beside it, and the rest above or below it, in its column.
     */
    const sideAt = (box: Box, dx: number, dy: number): Side => {
      if (single) return dy < 0 ? 'above' : 'below';
      if (Math.abs(dx) < 0.18 && Math.abs(dy) < 0.16) return 'swap';
      if (Math.abs(dx) > 0.3 && splits(box)) return dx < 0 ? 'left' : 'right';
      return dy < 0 ? 'above' : 'below';
    };
    const aim = () => {
      if (lifted) lifted.style.transform = `translate(${at.x - hold.x}px, ${at.y - hold.y}px) scale(${scale}) rotate(1deg)`;
      if (says) says.style.transform = `translate(${at.x + 14}px, ${at.y + 18}px)`;
      if (changedAt && Math.hypot(at.x - changedAt.x, at.y - changedAt.y) < SETTLE) return;
      const page = grid.current!.getBoundingClientRect();
      const x = ((at.x - page.left) / (page.width + GAP)) * COLUMNS, y = (at.y - page.top) / STEP;
      const here = shown();
      const on = here.find((t) => inside(t, x, y));
      // Over its own place, or the one just made for it: that is where it goes.
      if (on?.id === id || x < 0 || x >= COLUMNS || y < -2) return;
      let next: Grid, words: string;
      if (on) {
        // How wide it was before this drag made room says whether it can be shared.
        const side = sideAt(boxOf(start, on.id)!, (x - on.x) / on.w - 0.5, (y - on.y) / on.h - 0.5);
        next = put(start, id, on.id, side);
        words = WORDS[side];
      } else {
        const hole = !single && holesIn(here).find((h) => inside(h, x, y));
        if (hole) { next = fillHole(start, id, hole); words = 'Fill this space'; } else if (y >= endOf(here) - 1) {
          const above = here.filter((t) => t.id !== id && x >= t.x && x < t.x + t.w).at(-1);
          next = toBottom(start, id, above?.x ?? 0, above?.w ?? COLUMNS);
          words = 'Put at the end';
        } else return;
      }
      if (says) says.textContent = words;
      if (sameGrid(next, plan)) return;
      plan = next;
      changedAt = at;
      now.current.setPreview(plan);
    };
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      if (!scroller) return;
      const s = scroller.getBoundingClientRect();
      const by = at.y < s.top + EDGE.top ? at.y - s.top - EDGE.top : at.y > s.bottom - EDGE.bottom ? at.y - s.bottom + EDGE.bottom : 0;
      if (!by) return;
      const was = scroller.scrollTop;
      scroller.scrollTop += Math.max(-14, Math.min(14, by / 5));
      // The page moved under the pointer, so it is somewhere new even when it is still.
      if (scroller.scrollTop !== was) { changedAt = null; aim(); }
    };
    stop.current = follow(e, {
      cursor: 'grabbing', after: START,
      start: () => {
        lifted = card.cloneNode(true) as HTMLElement;
        lifted.removeAttribute('data-tile');
        lifted.setAttribute('aria-hidden', 'true');
        lifted.setAttribute('data-lifted', '');
        Object.assign(lifted.style, { position: 'fixed', left: '0', top: '0', width: `${r.width}px`, height: `${r.height}px`, margin: '0', zIndex: '60', pointerEvents: 'none', transformOrigin: '0 0', opacity: '0.9', boxShadow: '0 18px 40px rgb(0 0 0 / 0.22)' });
        says = document.createElement('div');
        says.className = 'drag-says';
        says.setAttribute('role', 'status');
        document.body.append(lifted, says);
        setGesture({ kind: 'move', id });
        scroll();
      },
      move: (p) => { at = p; aim(); },
      done: (kept) => {
        stop.current = null;
        cancelAnimationFrame(frame);
        lifted?.remove();
        says?.remove();
        setGesture(null);
        if (kept) commit(start, plan, id);
        else now.current.setPreview(null);
      },
    });
  };

  /** Pull a Tile's right edge, its bottom edge, or the corner between them. */
  const stretch = (id: string, kind: 'width' | 'height' | 'both') => (e: ReactPointerEvent) => {
    if (e.button !== 0 || stop.current) return;
    e.preventDefault();
    e.stopPropagation();
    const start = shown(), mine = boxOf(start, id)!;
    const from = { x: e.clientX, y: e.clientY };
    let plan = start;
    stop.current = follow(e, {
      cursor: kind === 'width' ? 'col-resize' : kind === 'height' ? 'row-resize' : 'nwse-resize', after: 2, start: () => setGesture({ kind, id }),
      move: (p) => {
        let next = start;
        if (kind !== 'height') next = pullSide(next, id, mine.x + mine.w + Math.round(((p.x - from.x) / (grid.current!.offsetWidth + GAP)) * COLUMNS));
        if (kind !== 'width') next = pullBottom(next, id, mine.h + Math.round((p.y - from.y) / STEP));
        if (sameGrid(next, plan)) return;
        plan = next;
        setGesture({ kind, id, label: kind === 'height' ? undefined : `${percentOf(boxOf(plan, id)!.w)}% wide` });
        now.current.setPreview(plan);
      },
      done: (kept) => { stop.current = null; setGesture(null); if (kept) commit(start, plan, id); else now.current.setPreview(null); },
    });
  };

  /** The edges of one card that can be pulled. Arrow keys work too. */
  const edges = (id: string, only: { height: boolean } = { height: true }) => {
    const mine = o.cells.find((c) => c.id === id)?.box;
    if (!mine) return null;
    const by = (make: (g: Grid) => Grid) => { const g = shown(); commit(g, make(g), id); };
    const keys = (steps: Record<string, () => void>) => (e: ReactKeyboardEvent) => { const go = steps[e.key]; if (go) { e.preventDefault(); go(); } };
    const active = (kind: Gesture['kind']) => gesture?.id === id && (gesture.kind === kind || gesture.kind === 'both');
    const bar = 'rounded-full bg-edge opacity-0 transition-opacity group-hover/card:opacity-100 group-hover/edge:bg-ink group-hover/edge:opacity-100 group-focus-visible/edge:bg-ink group-focus-visible/edge:opacity-100 pointer-coarse:opacity-100';
    const shared = !single && sharesEdge(o.cells.map((c) => ({ id: c.id, ...c.box })), id);
    return (
      <>
        {!single && (
          <div
            role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Resize width" aria-valuenow={percentOf(mine.w)}
            title={shared ? 'Drag to share the width with the chart beside it. Double-click for the full width' : 'Drag in to make room for another chart beside this one. Double-click for the full width'}
            className="group/edge absolute -right-[17px] bottom-4 top-0 z-10 flex w-4 cursor-col-resize touch-none items-center justify-center outline-none"
            onPointerDown={stretch(id, 'width')} onDoubleClick={() => by((g) => setColumns(g, id, COLUMNS))}
            onKeyDown={keys({ ArrowLeft: () => by((g) => pullSide(g, id, mine.x + mine.w - 1)), ArrowRight: () => by((g) => pullSide(g, id, mine.x + mine.w + 1)) })}
          >
            <span className={cx('h-10 w-1', bar, active('width') && 'bg-ink! opacity-100!')} />
          </div>
        )}
        {/* Words are as tall as they need. */}
        {only.height && <div
          role="separator" aria-orientation="horizontal" tabIndex={0} aria-label="Resize height" aria-valuenow={mine.h}
          title="Drag to make only this chart taller or shorter. Double-click for automatic"
          className="group/edge absolute -bottom-[17px] left-3 right-4 z-10 flex h-4 cursor-row-resize touch-none items-center justify-center outline-none"
          onPointerDown={stretch(id, 'height')} onDoubleClick={() => by((g) => g.map((t) => (t.id === id ? { ...t, auto: true } : t)))}
          onKeyDown={keys({ ArrowUp: () => by((g) => pullBottom(g, id, mine.h - 1)), ArrowDown: () => by((g) => pullBottom(g, id, mine.h + 1)) })}
        >
          <span className={cx('h-1 w-10', bar, active('height') && 'bg-ink! opacity-100!')} />
        </div>}
        {!single && only.height && (
          <div data-corner aria-hidden title="Drag to change the width and the height" className="group/corner absolute -bottom-1 -right-1 z-20 flex h-5 w-5 cursor-nwse-resize touch-none items-center justify-center" onPointerDown={stretch(id, 'both')}>
            <svg width="9" height="9" viewBox="0 0 9 9" className="text-edge opacity-0 transition-opacity group-hover/card:opacity-100 group-hover/corner:text-ink pointer-coarse:opacity-100"><path d="M8 1v5a2 2 0 0 1-2 2H1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </div>
        )}
        {gesture?.id === id && gesture.label && <span role="status" className="absolute bottom-3 right-4 z-20 rounded bg-ink px-2 py-1 text-[11px] tabular-nums text-on-ink">{gesture.label}</span>}
      </>
    );
  };

  // When charts change places, they slide there, so it is clear what moved where.
  const before = useRef<{ key: string; at: ReturnType<typeof places> } | null>(null);
  useLayoutEffect(() => {
    const was = before.current;
    const key = JSON.stringify(o.cells.map((c) => [c.id, c.box.x, c.box.y]));
    if (was?.key === key) return;
    const at = places();
    before.current = { key, at };
    if (!was || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const el of grid.current?.querySelectorAll<HTMLElement>(':scope > [data-tile]') ?? []) {
      const a = was.at.get(el.dataset.tile!), b = at.get(el.dataset.tile!)!;
      if (a && (a.left !== b.left || a.top !== b.top)) el.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
    }
  });

  /** The empty spaces a chart can be put in, as they are on screen. */
  const holes: Hole[] = single ? [] : holesIn(o.cells.map((c) => ({ id: c.id, ...c.box })));
  return { grid, grab, edges, holes, busy: !!gesture, moving: gesture?.kind === 'move' ? gesture.id : null, save, shown };
}
