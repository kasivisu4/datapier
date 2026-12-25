import { useEffect, useId, useRef, useState } from 'react';
import { astToDOM, parseSpec } from '@uwdata/mosaic-spec';
import { Selection } from '@uwdata/vgplot';
import { onDatabaseChange, type Row } from '../engine/duckdb';
import { useApp, type ChartKind } from '../app/store';
import { valueText, type Forecast } from '../core/forecast';
import { dressAxes } from '../spec/dress';
import type { Frame } from '../spec/arrange';
import { readable, tick } from '../core/number';
import { cell, pct } from './format';
import { cx } from './primitives';
import { Sketch, sketchOf } from './Sketch';
import { followOn, ROUND_FROM, smooth, type SmoothPlot } from './smooth';
import { clearable, dropPicked, handOver, letGoOf, markPicked, partAt, partPicked, type DrawnChart } from './zoom';
import { partEvents, showParts, type PartHands } from './parts';
import type { Part, Zoomable } from '../core/drill';

/** One cross-filter selection shared by every chart on the dashboard. */
export const dashboardFilter = Selection.crossfilter();
// A selection belongs to the charts that made it, and those are drawn again on the other database.
onDatabaseChange(() => dashboardFilter.reset());
/** Each dashboard chart's last drawing: closed and opened again, a chart still knows what was selected on it. */
const lastDrawn = new Map<string, DrawnPlot>();
/** The plot a Tile was last drawn as, to tell its own selection from the other charts'. */
export const drawnFrom = (tile: string): unknown => lastDrawn.get(tile);
// Other data: nothing selected before means anything there.
useApp.subscribe((s, was) => { if (s.profile !== was.profile && was.profile) { lastDrawn.clear(); dashboardFilter.reset(); } });
const sharedParams = () => new Map<string, unknown>([['filter', dashboardFilter]]);

/** What can change on a drawn chart without building it again: its size, and the ticks that follow from it. */
const SIZING = ['width', 'height', 'marginTop', 'marginBottom', 'xTicks', 'yTicks', 'xPadding', 'yPadding'];
const split = (spec: Record<string, unknown>) => ({
  size: Object.fromEntries(SIZING.map((k) => [k, spec[k]])),
  rest: JSON.stringify(Object.fromEntries(Object.entries(spec).filter(([k]) => !SIZING.includes(k)))),
});
interface DrawnPlot extends DrawnChart, Pick<SmoothPlot, 'getAttribute'> { marks: (DrawnChart['marks'][number] & { destroy?(): void; queryError?(e: Error): unknown; requestQuery?(): unknown })[]; setAttribute(name: string, value: unknown, options?: { silent: boolean }): boolean; render(): Promise<void> }

/** Zooming by hand: a double-click zooms in, and `onPick` hears what a click or a drag selected, with a way to let go of it. */
export interface ZoomHands { where: Zoomable; onPick(part: Part | null, drop?: () => void): void; zoom(part: Part): void }

/** Until its first picture arrives, a sketch of it stands in. `wait`: what it needs to know about its data isn't in yet. */
export function MosaicChart({ spec, version, wait = false, width, frame, hands, parts, keep }: { /** The Tile it is on the dashboard. */ keep?: string; /** Its parts can be selected: an axis, a bar, its average line. */ parts?: PartHands; spec: Record<string, unknown>; version: number; wait?: boolean; width: number; frame: Frame; hands?: ZoomHands }) {
  const ref = useRef<HTMLDivElement>(null);
  /** The sketch is there, fading as the chart appears, or gone. */
  const [sketch, setSketch] = useState<'on' | 'fading' | 'off'>('on');
  const [error, setError] = useState<string | null>(null);
  const { size, rest } = split(spec);
  const sizeKey = JSON.stringify(size);
  /** The size the chart should have now, and the one it was last drawn at. */
  const wanted = useRef(size);
  wanted.current = size;
  const drawn = useRef<{ plot: DrawnPlot; at: string } | null>(null);
  /** The drawing before this one, for what was selected on it. */
  const last = useRef<DrawnPlot | null>(null);
  const reach = useRef(hands);
  reach.current = hands;
  const partHands = useRef(parts);
  partHands.current = parts;
  const [events] = useState(() => partEvents(() => ({ plot: drawn.current?.plot ?? null, hands: partHands.current, where: reach.current?.where })));
  const on = parts?.on ?? null, selectable = !!parts;
  useEffect(() => {
    if (!selectable || !ref.current) return;
    const root = ref.current, show = () => showParts(root, partHands.current?.on ?? null);
    show();
    // Drawn again at another size, or with other rows, its parts are new ones.
    const seen = new MutationObserver(show);
    seen.observe(root, { childList: true, subtree: true });
    return () => seen.disconnect();
  }, [on, selectable]);
  useEffect(() => {
    const onChange = () => { const h = reach.current, d = drawn.current; if (d) markPicked(d.plot); if (h) h.onPick(d && partPicked(d.plot, h.where), d ? letGoOf(d.plot) : undefined); };
    dashboardFilter.addEventListener('value', onChange);
    return () => dashboardFilter.removeEventListener('value', onChange);
  }, []);

  const resize = () => {
    const d = drawn.current;
    const at = JSON.stringify(wanted.current);
    // Not drawn yet, even if the picture before it is still up: it is checked again once it is.
    if (!d || d.at === at || !d.plot.element.querySelector('svg')) return;
    d.at = at;
    for (const [k, v] of Object.entries(wanted.current)) d.plot.setAttribute(k, v, { silent: true });
    void d.plot.render();
  };

  useEffect(() => {
    if (wait) return;
    let cancelled = false;
    let el: Element | null = null;
    let plot: DrawnPlot | undefined;
    let late: ReturnType<typeof setTimeout> | undefined;
    setError(null);
    (async () => {
      try {
        const at = JSON.stringify(wanted.current);
        const ast = parseSpec({ ...JSON.parse(rest), ...JSON.parse(at) } as never);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { element } = await astToDOM(ast, { params: sharedParams() as any });
        const made = (element as unknown as { value?: DrawnPlot }).value;
        // No longer wanted, but already asking for data: let go of it here, as nothing else knows of it.
        if (cancelled) { for (const m of made?.marks ?? []) m.destroy?.(); return; }
        dressAxes(element);
        el = element as Element;
        plot = made;
        if (plot) {
          smooth(plot as unknown as SmoothPlot);
          clearable(plot);
          // It may have asked for its data already, filtered by its own selection.
          const before = last.current ?? (keep ? lastDrawn.get(keep) : undefined);
          if (before && handOver(before, plot)) for (const m of plot.marks) m.requestQuery?.();
          last.current = plot;
          if (keep) lastDrawn.set(keep, plot);
        }
        drawn.current = plot ? { plot, at } : null;
        // The chart drawn before stays up until this one has its picture, then this one moves on from it.
        const show = () => {
          if (cancelled || !el || el.parentNode === ref.current) return;
          clearTimeout(late);
          const old = ref.current?.firstElementChild;
          ref.current?.replaceChildren(el);
          setSketch((s) => (s === 'on' ? 'fading' : s));
          if (plot) followOn(old, plot as unknown as SmoothPlot);
          resize(); // The size can change while the chart is being drawn.
        };
        const seen = new MutationObserver(() => { seen.disconnect(); show(); });
        seen.observe(el, { childList: true });
        // If it can't be drawn, an old picture must not pass for it. A sketch can't: it goes on until there is an answer.
        if (ref.current?.firstElementChild) late = setTimeout(show, 10_000);
        for (const m of plot?.marks ?? []) m.queryError = (e) => { if (!cancelled && !ref.current?.querySelector('svg')) { setSketch('off'); setError(e.message); } };
      } catch (e) {
        if (cancelled) return;
        ref.current?.replaceChildren();
        setSketch('off');
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      drawn.current = null;
      reach.current?.onPick(null);
      clearTimeout(late);
      // Let go of its queries too: a chart no one sees would go on asking for data at every selection.
      for (const m of plot?.marks ?? []) m.destroy?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rest, version, wait]);

  // A new size redraws the chart in place: no flash, and a selection made on it stays.
  useEffect(() => {
    resize();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizeKey]);

  return (
    <div
      data-plot className="mosaic-chart relative" style={{ minHeight: frame.height }} aria-busy={sketch === 'on'} {...(parts && events)}
      onDoubleClick={(e) => {
        const plot = drawn.current?.plot;
        const part = hands && plot ? partAt(plot, hands.where, e) : null;
        if (!part) return;
        window.getSelection()?.removeAllRanges();
        dropPicked(plot!);
        hands!.zoom(part);
      }}
    >
      {error && <p className="text-xs text-bad">This chart could not be drawn: {error}</p>}
      {sketch !== 'off' && <div className={cx('pointer-events-none absolute left-0 top-0', sketch === 'fading' && 'fading')} onAnimationEnd={(e) => e.target === e.currentTarget && setSketch('off')}><Sketch kind={sketchOf(spec)} width={width} frame={frame} /></div>}
      <div ref={ref} className={cx(sketch === 'fading' && 'arriving')} />
    </div>
  );
}

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** The most bars an answer's chart draws. */
const BARS = 60;

/** Small chart for answers and pinned tiles: line, bar, number or table. On the dashboard, `width` and `frame` come from its place in the row, so it lines up with the charts beside it. */
export function AutoChart({ rows, columns, kind, width = 420, height = 170, frame = { height, marginTop: 10, marginBottom: 24 } }: { rows: Row[]; columns: string[]; kind: ChartKind; width?: number; height?: number; frame?: Frame }) {
  if (!rows.length) return <p className="text-xs text-muted">No rows.</p>;
  // Prefer a rate or share; otherwise the last number column.
  const nums = columns.filter((c, i) => i > 0 && isNum(rows[0][c]));
  const numCol = nums.find((c) => /rate|pct|percent|share/i.test(c)) ?? nums.at(-1) ?? columns.find((c) => isNum(rows[0][c]));
  // A single number only when asked for, or when the result is one value. A one-row result with
  // several columns is a record: picking one of its numbers would hide the rest.
  if (kind !== 'table' && (kind === 'number' || (rows.length === 1 && columns.length === 1 && numCol))) {
    const v = rows[0][numCol ?? columns[0]];
    const label = numCol ?? columns[0];
    return (
      <div className="py-2">
        <div className="break-words text-3xl font-semibold tabular-nums" title={String(v)}>{/pct|rate|percent/i.test(label) && isNum(v) ? pct(v as number) : isNum(v) ? readable(v as number) : cell(v)}</div>
        <div className="text-xs text-muted mt-1">{label.replaceAll('_', ' ')}</div>
      </div>
    );
  }
  if (kind === 'table' || !numCol || columns.length < 2) return <ResultTable rows={rows} columns={columns} max={8} />;
  const xCol = columns[0] === numCol ? columns[1] : columns[0];
  // A line reads the same with many points. More bars than this are too thin to tell apart, so the rest are left out, and it says so.
  const line = kind === 'line';
  const data = (line ? rows : rows.slice(0, BARS)).map((r) => ({ x: String(r[xCol]), y: Number(r[numCol]) }));
  return (
    <>
      <MiniChart data={data} kind={line ? 'line' : 'bar'} yLabel={numCol} width={width} frame={frame} />
      {data.length < rows.length && <p className="mt-1 text-[12px] text-muted">The first {data.length} of {rows.length.toLocaleString('en-US')} are drawn.</p>}
    </>
  );
}

/** What happened as a solid line, what the model runner predicts as a dashed one with hollow points inside its range. */
export function ForecastChart({ forecast: { points, xLabel, yLabel, percent }, height: H = 170 }: { forecast: Forecast; height?: number }) {
  const W = 420, m = { l: 44, r: 10, t: 10, b: 24 }, hatch = useId();
  const all = points.flatMap((p) => [p.actual, p.low, p.high, p.predicted]).filter((v): v is number => v != null);
  const min = Math.min(0, ...all), max = niceMax(Math.max(0, ...all));
  const xw = (W - m.l - m.r) / points.length;
  const x = (i: number) => m.l + xw * i + xw / 2;
  const y = (v: number) => m.t + (H - m.t - m.b) * (1 - (v - min) / (max - min || 1));
  const path = (list: { i: number; v: number }[]) => list.map(({ i, v }, k) => `${k ? 'L' : 'M'}${x(i)},${y(v)}`).join('');
  const of = (key: 'actual' | 'predicted' | 'low' | 'high') => points.flatMap((p, i) => (p[key] == null ? [] : [{ i, v: p[key]! }]));
  const actual = of('actual'), predicted = of('predicted'), low = of('low'), high = of('high');
  // Start the dashes at the last actual value, unless the two lie over each other.
  const joined = actual.length && predicted.length && actual.at(-1)!.i < predicted[0].i ? [actual.at(-1)!, ...predicted] : predicted;
  const every = Math.ceil(points.length / 7);
  const ticks = [0, 0.5, 1].map((t) => min + (max - min) * t);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${yLabel} by ${xLabel}: actual values, then predicted ones with their range`}>
        <defs><pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line y2="4" stroke="var(--color-muted)" strokeWidth="1.5" /></pattern></defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
            <text x={m.l - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--color-muted)">{percent ? `${+t.toFixed(1)}%` : tick(Number(t.toPrecision(3)))}</text>
          </g>
        ))}
        {low.length > 0 && <path d={`${path(high)}${path([...low].reverse()).replace('M', 'L')}Z`} fill={`url(#${hatch})`} />}
        <path d={path(actual)} fill="none" stroke="var(--chart-line)" strokeWidth={2} />
        <path d={path(joined)} fill="none" stroke="var(--color-ink)" strokeWidth={1.5} strokeDasharray="4 3" />
        {predicted.map(({ i, v }) => <circle key={i} cx={x(i)} cy={y(v)} r={2.5} fill="var(--color-panel)" stroke="var(--color-ink)" strokeWidth={1.5} />)}
        {points.map((p, i) => (
          <rect key={i} x={x(i) - xw / 2} y={m.t} width={xw} height={H - m.t - m.b} fill="transparent">
            <title>{[p.x, p.actual != null && `Actual: ${valueText(p.actual, percent)}`, p.predicted != null && `Predicted: ${valueText(p.predicted, percent)} (${valueText(p.low!, percent)} to ${valueText(p.high!, percent)})`].filter(Boolean).join('\n')}</title>
          </rect>
        ))}
        {points.map((p, i) => (i % every === 0 ? <text key={i} x={x(i)} y={H - m.b + 16} textAnchor="middle" fontSize="10" fill="var(--color-muted)">{p.x}</text> : null))}
      </svg>
      <figcaption className="mt-0.5 flex gap-3 text-[10px] text-muted">
        <span><span aria-hidden className="text-chart-line">━</span> Actual</span><span>╌○ Predicted</span><span><svg aria-hidden width="14" height="8" className="mr-1 inline-block"><rect width="14" height="8" fill={`url(#${hatch})`} /></svg>Likely range</span>
      </figcaption>
    </figure>
  );
}

function MiniChart({ data, kind, yLabel, width: W, frame }: { data: { x: string; y: number }[]; kind: 'line' | 'bar'; yLabel: string; width: number; frame: Frame }) {
  const H = frame.height, m = { l: 40, r: 10, t: frame.marginTop, b: frame.marginBottom };
  const max = Math.max(0, ...data.map((d) => d.y));
  const min = Math.min(0, ...data.map((d) => d.y));
  const yMax = niceMax(max);
  const xw = (W - m.l - m.r) / data.length;
  const y = (v: number) => m.t + (H - m.t - m.b) * (1 - (v - min) / (yMax - min || 1));
  const x = (i: number) => m.l + xw * i + xw / 2;
  const ticks = [0, 0.5, 1].map((t) => min + (yMax - min) * t);
  // As many labels as fit beside each other.
  const monthly = data.every((d) => /^\d{4}-\d\d-01/.test(d.x));
  const label = (s: string) => (monthly || s.length > 10 ? s.slice(0, 7) : s);
  const every = Math.max(1, Math.ceil((Math.max(...data.map((d) => label(d.x).length)) * 6 + 8) / xw));
  const isPct = /pct|rate|percent/i.test(yLabel);
  const fmtY = (v: number) => (isPct ? `${+v.toFixed(1)}%` : Math.abs(v) >= 1e6 ? tick(Number(v.toPrecision(3))) : Math.abs(v) >= 1e3 ? `${+(v / 1e3).toFixed(0)}K` : `${+v.toFixed(1)}`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${kind} chart of ${yLabel}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
          <text x={m.l - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--color-muted)">{fmtY(t)}</text>
        </g>
      ))}
      {kind === 'bar'
        ? data.map((d, i) => (
            <rect key={i} x={x(i) - Math.max(1, xw * 0.36)} width={Math.max(2, xw * 0.72)} y={Math.min(y(d.y), y(0))} height={Math.abs(y(0) - y(d.y))} data-end={xw * 0.72 < ROUND_FROM ? undefined : d.y < 0 ? 'bottom' : 'top'} fill="var(--chart-primary)">
              <title>{`${d.x}: ${fmtY(d.y)}`}</title>
            </rect>
          ))
        : (
          <>
            <path d={data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.y)}`).join('')} fill="none" stroke="var(--chart-line)" strokeWidth={2} />
            {data.map((d, i) => (
              <circle key={i} cx={x(i)} cy={y(d.y)} r={6} fill="transparent">
                <title>{`${d.x}: ${fmtY(d.y)}`}</title>
              </circle>
            ))}
          </>
        )}
      {data.map((d, i) => (i % every === 0 ? <text key={i} x={x(i)} y={H - m.b + 18} textAnchor="middle" fontSize="10" fill="var(--color-muted)">{label(d.x)}</text> : null))}
    </svg>
  );
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const s of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * p >= v) return s * p;
  return 10 * p;
}

export function ResultTable({ rows, columns, max = 200 }: { rows: Row[]; columns: string[]; max?: number }) {
  return (
    <div className="overflow-auto max-h-[420px] rounded border border-line">
      <table className="w-full text-xs tabular-nums">
        <thead className="sticky top-0 bg-faint">
          <tr>{columns.map((c) => <th key={c} className={cx('px-2.5 py-1.5 font-medium text-ink-2 whitespace-nowrap', isNum(rows[0]?.[c]) ? 'text-right' : 'text-left')}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, max).map((r, i) => (
            <tr key={i} className="border-t border-line">
              {columns.map((c) => <td key={c} className={`px-2.5 py-1 whitespace-nowrap ${typeof r[c] === 'number' ? 'text-right' : ''}`} title={isNum(r[c]) && !Number.isInteger(r[c]) ? String(r[c]) : undefined}>{cell(r[c])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > max && <p className="px-2.5 py-1.5 text-[11px] text-muted">Showing {max} of {rows.length} rows.</p>}
    </div>
  );
}

/** Evidence for a question: the headline number under each option. */
export function ImpactBars({ values, labels, current, unit = '%' }: { values: Record<string, number>; labels: Record<string, string>; current: string | null; unit?: string }) {
  const entries = Object.entries(values).filter(([, v]) => Number.isFinite(v));
  const max = Math.max(...entries.map(([, v]) => v), 0.0001);
  return (
    <div className="space-y-1.5">
      {entries.map(([id, v]) => (
        <div key={id} className="grid grid-cols-[1fr_auto] items-center gap-2">
          <div>
            <div className="text-[11px] text-ink-2 truncate">{labels[id] ?? id}{id === current && <span className="text-muted"> · drafted</span>}</div>
            <div className="h-2 rounded-r-sm bg-wash">
              <div className="h-2 rounded-r-sm" style={{ width: `${(v / max) * 100}%`, background: id === current ? 'var(--chart-primary)' : 'var(--chart-muted)' }} />
            </div>
          </div>
          <div className="text-xs font-semibold tabular-nums w-14 text-right">{unit === '%' ? pct(v) : readable(Math.round(v))}</div>
        </div>
      ))}
    </div>
  );
}

/** SQL and answer tiles draw their rows with a small chart: these marks map onto it. */
export const tableKind = (mark?: string): 'line' | 'bar' | 'table' | 'number' => (mark === 'line' || mark === 'bar' || mark === 'number' ? mark : mark === 'histogram' ? 'bar' : 'table');
