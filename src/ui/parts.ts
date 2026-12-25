// Selecting parts of a drawn chart by clicking them, or with Tab, the arrows and Enter. The names of the parts are in
// core/chartParts.ts. A click on a mark also filters the other charts: Mosaic does that for bars, and `pickPart` for
// what is drawn along a scale (a line, a histogram), where Mosaic only listens to drags.
import type * as React from 'react';
import { partOfGroup, type PartId } from '../core/chartParts';
import { partName, type Part, type Zoomable } from '../core/drill';
import { cell } from './format';
import { partAt, partPicked, pickPart, type DrawnChart } from './zoom';

export interface PartHands { /** The part selected on this chart. */ on: PartId | null; pick(part: PartId | null, name?: string): void }

const groupsOf = (root: Element) => [...root.querySelectorAll<SVGGElement>('svg > g[aria-label]')];
const partOfEl = (g: Element) => partOfGroup(g.getAttribute('aria-label') ?? '', g.textContent ?? '');

/** The clear sheet over a line or a histogram that takes drags. */
const onSheet = (target: EventTarget) => !!(target as Element).closest?.('.interval-x, .interval-y');

/** The part of the chart something drawn belongs to. */
export function partFrom(target: Element): PartId | null {
  if (target.closest('.legend')) return 'legend';
  if (onSheet(target)) return 'marks';
  const g = target.closest('svg > g[aria-label]');
  return g && partOfEl(g);
}

const marksIn = (root: Element) => [...root.querySelectorAll<SVGElement>('svg > g:is([aria-label="bar"], [aria-label="rect"], [aria-label="dot"]) > :is(rect, circle):not([data-leaving])')];
const KEYS = ['Enter', ' ', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
/** More marks than this can't be walked through one by one. */
const WALK = 400;

/** Shows the selected part, and lets the keyboard reach each one. Run again whenever the chart is drawn again. */
export function showParts(root: Element, on: PartId | null) {
  const seen = new Set<PartId>();
  for (const el of [...groupsOf(root), ...root.querySelectorAll('.legend')]) {
    const part = el.matches('.legend') ? 'legend' as const : partOfEl(el);
    if (!part || part === 'marks') continue;
    el.toggleAttribute('data-part-on', on === part);
    el.setAttribute('data-el', part);
    // One stop for each part, on the group with its words.
    const words = part === 'legend' || !!el.textContent?.trim();
    if (!words || seen.has(part)) continue;
    seen.add(part);
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-pressed', String(on === part));
  }
  const marks = marksIn(root);
  if (marks.length > WALK) return;
  const at = marks.find((m) => m === document.activeElement) ?? marks.find((m) => m.dataset.picked === 'yes') ?? marks[0];
  for (const m of marks) { m.setAttribute('tabindex', m === at ? '0' : '-1'); m.setAttribute('role', 'button'); }
}

/** What Mosaic's click picker holds, in words. Null once the click let go of it. */
function clicked(plot: DrawnChart, where?: Zoomable): string | null | undefined {
  const picker = plot.interactors?.find((p) => p.fields);
  if (!picker) return undefined;
  const value = picker.value as unknown[][] | null;
  if (!value?.length) return null;
  const part = where && partPicked(plot, where);
  return part ? partName(part) : value.map(([v]) => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? '(blank)' : cell(v))).join(', ');
}

/** The handlers of one chart. `now` gives what is on screen: a chart is drawn again while these stay. */
export function partEvents(now: () => { plot: DrawnChart | null; hands?: PartHands; where?: Zoomable }) {
  let down: { x: number; y: number; was: Part | null } | null = null;
  /** The click that is about to select something. */
  let late: ReturnType<typeof setTimeout> | undefined;
  const pickMark = (at: { clientX: number; clientY: number }, was: Part | null) => {
    const { plot, hands, where } = now();
    if (!plot || !hands) return;
    const name = clicked(plot, where);
    if (name !== undefined) return hands.pick(name === null ? null : 'marks', name ?? undefined);
    const part = where && partAt(plot, where, at);
    if (!part) return hands.pick('marks');
    if (was && was.min === part.min && was.max === part.max) { pickPart(plot, null); return hands.pick(null); }
    pickPart(plot, part);
    hands.pick('marks', partName(part));
  };
  return {
    onPointerDownCapture(e: React.PointerEvent) {
      const { plot, hands, where } = now();
      if (!plot || !hands) return;
      down = { x: e.clientX, y: e.clientY, was: where ? partPicked(plot, where) : null };
      const part = partFrom(e.target as Element);
      // Selecting an axis isn't letting go of a bar, which is what Mosaic takes a click beside the bars for.
      if (part && part !== 'marks') e.stopPropagation();
    },
    onPointerUpCapture(e: React.PointerEvent) {
      const from = down, at = { clientX: e.clientX, clientY: e.clientY };
      if (!from || !onSheet(e.target)) return;
      down = null;
      // The brush swallows some clicks, and lets go of what was selected as the mouse comes up. This waits until it has.
      clearTimeout(late);
      late = setTimeout(() => {
        const { plot, hands, where } = now();
        if (!plot || !hands) return;
        if (Math.hypot(at.clientX - from.x, at.clientY - from.y) <= 4) return pickMark(at, from.was);
        const dragged = where && partPicked(plot, where);
        if (dragged) hands.pick('marks', partName(dragged));
      });
    },
    onClick(e: React.MouseEvent) {
      const { hands } = now(), from = down;
      down = null;
      if (!hands || !from || e.detail > 1) return;
      const part = partFrom(e.target as Element);
      if (part && part !== 'marks') return hands.pick(hands.on === part ? null : part);
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4) return;
      if (part) pickMark(e, from.was); else hands.pick(null);
    },
    onDoubleClickCapture(e: React.MouseEvent) {
      const { plot, hands, where } = now();
      if (!plot || !hands || !where || !partAt(plot, where, e)) return;
      // It zooms in (Charts.tsx). Its last click is still waiting, and would select the bar again on the zoomed chart.
      clearTimeout(late);
      hands.pick(null);
    },
    onKeyDown(e: React.KeyboardEvent) {
      const { plot, hands, where } = now(), el = e.target as SVGElement;
      if (!plot || !hands || !KEYS.includes(e.key)) return;
      const part = el.dataset?.el as PartId | undefined, act = e.key === 'Enter' || e.key === ' ';
      if (part && act) { e.preventDefault(); hands.pick(hands.on === part ? null : part); return; }
      const marks = marksIn(plot.element), i = marks.indexOf(el);
      if (i < 0) return;
      e.preventDefault();
      if (!act) {
        const next = marks[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + marks.length) % marks.length];
        el.setAttribute('tabindex', '-1');
        next.setAttribute('tabindex', '0');
        next.focus();
        return;
      }
      const r = el.getBoundingClientRect(), at = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }, was = where ? partPicked(plot, where) : null;
      // Mosaic listens to the pointer, so the key stands in for one.
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey: e.shiftKey, ...at }));
      down = null;
      pickMark(at, was);
    },
  };
}
