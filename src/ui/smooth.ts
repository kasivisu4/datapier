// Keeps charts calm while a selection on another chart filters them. Mosaic draws a whole new picture for every
// result; here the axes are held where they were, and each bar, line and dot moves from its old place to its new one.
import { dashboardFilter } from './Charts';
import { markPicked, type DrawnChart } from './zoom';

interface Scale { type?: string; domain?: unknown[] }
interface Channel { channel: string; as?: string; value?: unknown; field?: unknown }
interface PlotMark { type?: string; channels?: Channel[]; data?: { columns?: Record<string, ArrayLike<unknown>> } }
export interface SmoothPlot {
  element: Element; marks: PlotMark[]; interactors: { init(svg: SVGSVGElement): unknown }[]; render(): Promise<void>;
  getAttribute(name: string): unknown; setAttribute(name: string, value: unknown, options?: { silent: boolean }): boolean;
}
type Axis = 'x' | 'y';
type Range = [number, number];

/** How long a bar takes to reach its new size. Short enough to keep up with a drag. */
const MS = 180;
/** Filtered values may shrink to this share of the axis before it rescales to fit them. */
const LEAST = 0.35;
/** Room left above the values when an axis does rescale, so the next step of a drag rarely needs another. */
const SPARE = 1.25;

/** The axis that measures: along it the marks change, along the other one they stay put. */
export const valueAxis = (type?: string): Axis => (type === 'barX' || type === 'dot' ? 'x' : 'y');

/** The range to draw filtered values on: the one in use while they fit it and still fill enough of it. */
export function steadyRange(now: Range, data: Range): Range {
  const fits = data[0] >= now[0] && data[1] <= now[1];
  if (fits && data[1] - data[0] >= LEAST * (now[1] - now[0])) return now;
  if (data[1] === data[0]) return fits ? now : [Math.min(data[0], now[0]), Math.max(data[1], now[1])];
  return [data[0] < 0 ? data[0] * SPARE : data[0], data[1] > 0 ? data[1] * SPARE : data[1]];
}

/** The lowest and highest value drawn along an axis: whole bars when colors stack on them, and zero where bars start. */
export function rangeOf(marks: PlotMark[], axis: Axis, zero: boolean): Range | null {
  let lo = zero ? 0 : Infinity, hi = zero ? 0 : -Infinity;
  const see = (v: unknown) => { const n = typeof v === 'bigint' ? Number(v) : v; if (typeof n === 'number' && Number.isFinite(n)) { if (n < lo) lo = n; if (n > hi) hi = n; } };
  const other = axis === 'x' ? 'y' : 'x';
  for (const [i, m] of marks.entries()) {
    const columns = m.data?.columns;
    if (!columns) continue;
    const column = (c: (name: string) => boolean) => { const found = m.channels?.find((x) => x.field && c(x.channel)); return found?.as ? columns[found.as] : undefined; };
    const values = column((c) => c === axis);
    if (!values) continue;
    const place = i === 0 && /^(bar|rect)/.test(m.type ?? '') && column((c) => c === 'fill') ? column((c) => c === other || c === `${other}1`) : undefined;
    if (!place) { for (let k = 0; k < values.length; k++) see(values[k]); continue; }
    const up = new Map<string, number>(), down = new Map<string, number>();
    for (let k = 0; k < values.length; k++) {
      const v = Number(values[k]), key = String(place[k]), side = v < 0 ? down : up;
      if (Number.isFinite(v)) side.set(key, (side.get(key) ?? 0) + v);
    }
    for (const v of [...up.values(), ...down.values()]) see(v);
  }
  return lo <= hi ? [lo, hi] : null;
}

type Shot = Map<string, Record<string, string>>;
const MOVES: Record<string, string[]> = { rect: ['x', 'y', 'width', 'height'], circle: ['cx', 'cy'], line: ['x1', 'x2', 'y1', 'y2'], path: ['d'], text: ['transform'] };
/** A tick mark is a small path, placed by its transform as its label is. */
const movesOf = (el: SVGElement) => (el.localName === 'path' && el.hasAttribute('transform') ? ['transform'] : MOVES[el.localName]);
const isSvg = (el: Element | null | undefined): el is SVGSVGElement => !!el && el.matches('svg');

/**
 * Where an axis has a set range, Plot cuts its marks off at the edge: it adds a <clipPath> and wraps each mark in a
 * group. Mosaic numbers everything it finds, the <clipPath> too, so the marks after it get the number of the one
 * before, and a click on a bar finds nothing. This gives each mark its own number, on the group that holds its parts.
 */
export function numberMarks(svg: Element) {
  const counted = [...svg.children].filter((c) => c.hasAttribute('data-index'));
  if (!counted.some((c) => c.localName === 'clipPath')) return;
  const numbers = counted.map((c) => c.getAttribute('data-index')!);
  for (const c of counted) c.removeAttribute('data-index');
  counted.filter((c) => c.localName !== 'clipPath').forEach((c, i) => markGroup(c).setAttribute('data-index', numbers[i]));
}
const markGroup = (g: Element) => (g.hasAttribute('clip-path') && !g.hasAttribute('aria-label') && g.firstElementChild) || g;

/** The moving parts of a picture, each under a name it keeps from one picture to the next. */
function* parts(svg: SVGSVGElement, along: Axis): Generator<[string, SVGElement]> {
  for (const child of svg.children) {
    const g = markGroup(child);
    const label = g.getAttribute('aria-label') ?? '';
    const ticks = /-axis tick$|-axis tick label$|-grid$/.test(label);
    if ((!ticks && !g.hasAttribute('data-index')) || label === 'tip') continue;
    const ch = label[0];
    // Only the axis that measures rescales. Its ticks are named by their label, so "500" slides to where 500 is now.
    if (ticks && ch !== along) continue;
    const names = ticks ? [...svg.querySelectorAll(`g[aria-label="${ch}-axis tick label"] text`)].map((t) => t.textContent) : [];
    const els = [...g.children].filter((e) => e.localName in MOVES) as SVGElement[];
    for (const [i, el] of els.entries()) {
      const still = el.localName === 'rect' ? (along === 'y' ? 'x' : 'y') : el.localName === 'circle' ? 'cy' : null;
      const color = el.getAttribute('fill') ?? el.getAttribute('stroke') ?? '';
      const own = ticks ? names.length === els.length ? names[i] : i : still ? Math.round(Number(el.getAttribute(still))) : i;
      yield [`${label}|${ticks ? '' : g.getAttribute('data-index')}|${own}|${still || el.localName === 'path' ? color : ''}`, el];
    }
  }
}

function shoot(svg: SVGSVGElement, along: Axis): Shot {
  const out: Shot = new Map();
  for (const [key, el] of parts(svg, along)) out.set(key, Object.fromEntries(movesOf(el).map((a) => [a, el.getAttribute(a) ?? ''])));
  return out;
}

/** Numbers in a path, and what is left without them: two paths of one build can be walked number by number. */
const NUMBER = /-?\d+(?:\.\d+)?(?:e-?\d+)?/g;
/** Curves and areas go from one shape to the next number by number. Null when they aren't built alike. */
export function between(was: string, now: string): ((t: number) => string) | null {
  if (was.replace(NUMBER, '#') !== now.replace(NUMBER, '#')) return null;
  const a = was.match(NUMBER)!.map(Number), b = now.match(NUMBER)!.map(Number);
  return (t) => { let i = 0; return now.replace(NUMBER, () => { const v = a[i] + (b[i] - a[i]) * t; i++; return String(Math.round(v * 100) / 100); }); };
}

const pointsOf = (d: string) => [...d.matchAll(/([ML])([-\d.e]+),([-\d.e]+)/g)].map((m) => ({ c: m[1], x: Number(m[2]), y: Number(m[3]) }));
/** Where an old line was at this x. */
function heightAt(line: { x: number; y: number }[], x: number): number {
  const i = line.findIndex((p) => p.x >= x);
  if (i <= 0) return line[i === 0 ? 0 : line.length - 1].y;
  const a = line[i - 1], b = line[i];
  return b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
}
const MOVED = /^translate\(([-\d.e]+),([-\d.e]+)\)/;

type Step = (t: number) => void;
/** How one element gets from where it was to where it is now. */
function path(el: SVGElement, was: Record<string, string>): Step | null {
  if (was.d !== undefined) {
    const now = el.getAttribute('d') ?? '';
    const a = pointsOf(was.d), b = pointsOf(now);
    if (!a.length || !b.length || was.d === now) return null;
    if (/[CZ]/.test(now)) { const at = between(was.d, now); return at && ((t) => el.setAttribute('d', t === 1 ? now : at(t))); }
    const from = b.map((p) => heightAt(a, p.x));
    return (t) => el.setAttribute('d', t === 1 ? now : b.map((p, i) => `${p.c}${p.x},${from[i] + (p.y - from[i]) * t}`).join(''));
  }
  if (was.transform !== undefined) {
    const now = el.getAttribute('transform') ?? '';
    const a = MOVED.exec(was.transform), b = MOVED.exec(now);
    if (!a || !b || was.transform === now) return null;
    const rest = now.slice(b[0].length);
    const at = (i: number, t: number) => Number(a[i]) + (Number(b[i]) - Number(a[i])) * t;
    return (t) => el.setAttribute('transform', t === 1 ? now : `translate(${at(1, t)},${at(2, t)})${rest}`);
  }
  const moves = MOVES[el.localName].flatMap((k) => { const now = el.getAttribute(k); return now !== null && was[k] !== '' && was[k] !== now ? [[k, Number(was[k]), Number(now)] as const] : []; });
  return moves.length ? (t) => { for (const [k, a, b] of moves) el.setAttribute(k, String(a + (b - a) * t)); } : null;
}

const running = new WeakMap<SVGSVGElement, number>();

/** Move a picture's parts from where they were in the last one. What is new grows or fades in; what is gone shrinks away. */
function moveFrom(before: Shot, svg: SVGSVGElement, along: Axis, floor: number | undefined) {
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const [pos, size] = along === 'y' ? ['y', 'height'] : ['x', 'width'];
  const steps: Step[] = [];
  const left = new Set(before.keys());
  const groups = new Map<string, Element>();
  for (const [key, el] of parts(svg, along)) {
    left.delete(key);
    groups.set(key.split('|').slice(0, 2).join('|'), el.parentElement!);
    const was = before.get(key);
    if (was) { const s = path(el, was); if (s) steps.push(s); continue; }
    if (el.localName === 'rect' && floor !== undefined) {
      const at = Number(el.getAttribute(pos)), long = Number(el.getAttribute(size));
      steps.push((t) => { el.setAttribute(size, String(long * t)); el.setAttribute(pos, String(floor + (at - floor) * t)); });
    } else {
      const now = el.getAttribute('opacity');
      steps.push((t) => { if (t < 1) el.setAttribute('opacity', String(t)); else if (now === null) el.removeAttribute('opacity'); else el.setAttribute('opacity', now); });
    }
  }
  if (floor !== undefined) for (const key of left) {
    const was = before.get(key)!, [label, index, , color] = key.split('|');
    const g = groups.get(`${label}|${index}`) ?? [...svg.children].map(markGroup).find((c) => c.getAttribute('data-index') === index && c.getAttribute('aria-label') === label);
    if (!('width' in was) || !g) continue;
    const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [k, v] of Object.entries(was)) ghost.setAttribute(k, v);
    if (color) ghost.setAttribute('fill', color);
    ghost.setAttribute('pointer-events', 'none');
    ghost.setAttribute('data-leaving', '');
    g.append(ghost);
    const at = Number(was[pos]), long = Number(was[size]);
    steps.push((t) => { if (t === 1) return ghost.remove(); ghost.setAttribute(size, String(long * (1 - t))); ghost.setAttribute(pos, String(at + (floor - at) * t)); });
  }
  if (!steps.length) return;
  const start = performance.now();
  const frame = () => {
    const t = Math.min(1, (performance.now() - start) / MS), eased = 1 - (1 - t) ** 3;
    for (const s of steps) s(t === 1 ? 1 : eased);
    if (t < 1 && svg.isConnected) running.set(svg, requestAnimationFrame(frame));
  };
  for (const s of steps) s(0);
  running.set(svg, requestAnimationFrame(frame));
}

const svgEl = (name: string, attributes: Record<string, string>) => { const e = document.createElementNS('http://www.w3.org/2000/svg', name); for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v); return e; };
let shades = 0;

/** A bar thinner than this keeps its corners: rounded, it would be a needle. */
export const ROUND_FROM = 8;

/** Which end of each bar is its value, for index.css to round. In a stack that is only the outermost piece. `floor`: where bars start. */
export function roundEnds(bars: Iterable<SVGElement>, along: Axis, floor: number | undefined) {
  const [pos, size, still, thick] = along === 'y' ? ['y', 'height', 'x', 'width'] : ['x', 'width', 'y', 'height'];
  const outer = new Map<string, { el: SVGElement; end: number; out: string }>();
  for (const el of bars) {
    el.removeAttribute('data-end');
    const n = (k: string) => Number(el.getAttribute(k));
    if (n(thick) < ROUND_FROM || !n(size)) continue;
    const at = n(pos), to = at + n(size), below = floor !== undefined && (along === 'y' ? (at + to) / 2 > floor : (at + to) / 2 < floor);
    // Up and to the right for values over zero, down and to the left for those under it.
    const low = (along === 'y') !== below, end = low ? at : to, key = `${Math.round(n(still))}|${below}`, had = outer.get(key);
    if (!had || (low ? end < had.end : end > had.end)) outer.set(key, { el, end, out: along === 'y' ? (below ? 'bottom' : 'top') : below ? 'left' : 'right' });
  }
  for (const { el, out } of outer.values()) el.setAttribute('data-end', out);
}

/** Pictures already finished. It is done once, before they move: a moving bar has neither its length nor its place yet. */
const finished = new WeakSet<SVGSVGElement>();

/** What a Mosaic spec can't say about a finished picture: no words cover each other, a bar is rounded where its value ends, an area fades out toward zero, and a line of one point can be seen. */
function finish(svg: SVGSVGElement, along: Axis) {
  if (finished.has(svg)) return;
  finished.add(svg);
  for (const g of svg.querySelectorAll('g[aria-label="bar"], g[aria-label="rect"]')) roundEnds([...g.children].filter((e) => e.localName === 'rect') as SVGElement[], along, floorOf(svg, along));
  // A label centred on a line at the very end of the axis would stick out of the chart.
  const edge = svg.getBoundingClientRect();
  if (edge.width) for (const text of svg.querySelectorAll('g[data-index][aria-label="text"] text')) {
    const over = text.getBoundingClientRect().right - edge.right;
    if (over > 0) text.setAttribute('dx', String(-Math.ceil(over)));
    // Above a line near the top it would cover the axis's name: then it goes under the line.
    const r = text.getBoundingClientRect();
    if ([...svg.querySelectorAll('[aria-label$="-axis label"]')].some((n) => { const b = n.getBoundingClientRect(); return b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom; })) text.setAttribute('dy', '22');
  }
  // Values written beside their marks: one that would cover another goes a line higher, or stays in the tooltip.
  if (edge.width) for (const g of svg.querySelectorAll('g[data-index][aria-label="text"]')) {
    const placed: DOMRect[] = [];
    for (const text of g.children) {
      if (!text.textContent) continue;
      const clash = () => { const r = text.getBoundingClientRect(); return placed.some((p) => p.left < r.right + 2 && r.left < p.right + 2 && p.top < r.bottom && r.top < p.bottom); };
      for (const dy of [-12, -24, null]) {
        if (!clash()) break;
        if (dy === null || along === 'x') text.setAttribute('visibility', 'hidden');
        else text.setAttribute('dy', String(dy));
      }
      if (text.getAttribute('visibility') !== 'hidden') placed.push(text.getBoundingClientRect());
    }
  }
  for (const path of svg.querySelectorAll('g[aria-label="line"] path')) path.toggleAttribute('data-lone', !/[LC]/i.test(path.getAttribute('d') ?? ''));
  for (const g of svg.querySelectorAll('g[data-index][aria-label="area"]')) {
    const holder = g.hasAttribute('fill') ? g : g.querySelector('path[fill]');
    const color = holder?.getAttribute('fill');
    if (!holder || !color || color.startsWith('url')) continue;
    const id = `shade-${++shades}`;
    const fade = svgEl('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' });
    fade.append(svgEl('stop', { offset: '0', 'stop-color': color, 'stop-opacity': '0.2' }), svgEl('stop', { offset: '1', 'stop-color': color, 'stop-opacity': '0.02' }));
    svg.prepend(fade);
    holder.setAttribute('fill', `url(#${id})`);
    g.setAttribute('fill-opacity', '1');
  }
}

/** Where bars start, in pixels: zero, when the axis shows it. */
const floorOf = (svg: SVGSVGElement, along: Axis) => {
  const scale = (svg as unknown as { scale?(k: string): { domain?: number[]; apply(v: number): number } | undefined }).scale?.(along);
  const d = scale?.domain;
  return d && d[0] <= 0 && d[d.length - 1] >= 0 ? scale!.apply(0) : undefined;
};

/** Finish a picture drawn once, such as the Spec panel's. */
export function finishPlot(plot: SmoothPlot) {
  const svg = plot.element.firstElementChild;
  const along = valueAxis(plot.marks[0]?.type);
  if (isSvg(svg)) finish(svg, along);
}

/** Follow on from the picture a chart showed before it was built again, when both are the same size. */
export function followOn(old: Element | null | undefined, plot: SmoothPlot) {
  const was = old?.firstElementChild, now = plot.element.firstElementChild;
  const along = valueAxis(plot.marks[0]?.type);
  if (isSvg(now)) finish(now, along);
  if (isSvg(was) && isSvg(now) && sameSize(was, now)) moveFrom(shoot(was, along), now, along, floorOf(now, along));
}
const sameSize = (a: SVGSVGElement, b: SVGSVGElement) => a.getAttribute('viewBox') === b.getAttribute('viewBox');

/** From now on, this plot holds its axes while other charts filter it, and moves between pictures. */
export function smooth(plot: SmoothPlot) {
  const type = plot.marks[0]?.type;
  const along = valueAxis(type);
  const bars = /^(bar|rect)/.test(type ?? '');
  // A chart told where its axis ends keeps to that (log axes are).
  const free = (['x', 'y'] as const).filter((k) => plot.getAttribute(`${k}Domain`) === undefined);
  let rest: Partial<Record<Axis, unknown[]>> | null = null;
  let held: Range | null = null;
  const filtered = () => dashboardFilter.clauses.some((c) => c.predicate != null && (c.source as { mark?: { plot?: unknown } } | undefined)?.mark?.plot !== plot);
  // Before any other: they look for their mark by its number.
  plot.interactors.unshift({ init: numberMarks });
  const render = plot.render.bind(plot);
  plot.render = async () => {
    const active = filtered();
    if (active && rest) {
      for (const k of free) {
        if (k !== along) { plot.setAttribute(`${k}Domain`, rest[k], { silent: true }); continue; }
        const data = rangeOf(plot.marks, along, bars || !!plot.getAttribute(`${along}Zero`));
        if (held && data) held = steadyRange(held, data);
        if (held) plot.setAttribute(`${k}Domain`, held, { silent: true });
      }
    } else if (!active) {
      for (const k of free) plot.setAttribute(`${k}Domain`, undefined, { silent: true });
    }
    const was = plot.element.firstElementChild;
    const before = isSvg(was) ? shoot(was, along) : null;
    await render();
    const now = plot.element.firstElementChild;
    if (!isSvg(now)) return;
    if (!active) {
      const scale = (k: Axis) => (now as unknown as { scale?(k: string): Scale | undefined }).scale?.(k)?.domain;
      rest = Object.fromEntries(free.map((k) => [k, scale(k)]).filter(([, d]) => d)) as typeof rest;
      const r = rest?.[along];
      held = r && r.length === 2 && r.every((v) => typeof v === 'number') ? (r as Range) : null;
    }
    finish(now, along);
    markPicked(plot as unknown as DrawnChart);
    if (before && isSvg(was) && sameSize(was, now)) {
      cancelAnimationFrame(running.get(was) ?? 0);
      moveFrom(before, now, along, floorOf(now, along));
    }
  };
}
