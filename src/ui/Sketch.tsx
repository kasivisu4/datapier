import { useMemo } from 'react';
import type { Frame } from '../spec/arrange';
import { GAP, PLOT_FRAME } from '../spec/arrange';
import { useWidth } from './width';
import { cx } from './primitives';

export type SketchKind = 'line' | 'bars' | 'ranked' | 'histogram' | 'dots';

/** What a chart will look like, from the first mark of its spec. */
export const sketchOf = (spec: Record<string, unknown>): SketchKind => {
  const mark = (spec.plot as { mark?: string }[] | undefined)?.[0]?.mark;
  return mark === 'lineY' || mark === 'areaY' ? 'line' : mark === 'barX' ? 'ranked' : mark === 'dot' ? 'dots' : mark === 'rectY' ? 'histogram' : 'bars';
};

/** The same wobble every time, so a sketch doesn't change shape when it is drawn again. */
const shaky = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };

/** One pencil stroke through some points, a little off at each. */
function stroke(points: [number, number][], shake: () => number): string {
  const p = points.map(([x, y]) => [x + shake() * 2.4, y + shake() * 2.4]);
  return p.slice(1).reduce((d, [x, y], i) => {
    const [a, b] = p[i];
    return `${d}Q${((a + x) / 2 + shake() * 3).toFixed(1)},${((b + y) / 2 + shake() * 3).toFixed(1)} ${x.toFixed(1)},${y.toFixed(1)}`;
  }, `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`);
}

const SHAPES: Record<SketchKind, number[]> = {
  line: [0.35, 0.5, 0.42, 0.66, 0.6, 0.8, 0.7, 0.92],
  bars: [0.4, 0.62, 0.5, 0.85, 0.7],
  ranked: [0.95, 0.74, 0.6, 0.45, 0.36, 0.28, 0.2],
  histogram: [0.18, 0.4, 0.66, 0.9, 0.72, 0.5, 0.34, 0.2, 0.1],
  dots: [0.9, 0.75, 0.62, 0.5, 0.36, 0.24],
};

/**
 * A chart being drawn by hand, shown until the real one is ready. Its axes are where the real ones will be. It shows
 * the kind of chart, never made-up numbers: no ticks, no labels.
 */
export function Sketch({ kind, width, frame, className }: { kind: SketchKind; width: number; frame: Frame; className?: string }) {
  const { axes, marks } = useMemo(() => {
    const shake = shaky(kind.length * 7919 + 11);
    const left = kind === 'ranked' || kind === 'dots' ? 74 : 52, right = width - 20, top = frame.marginTop, bottom = frame.height - frame.marginBottom;
    const w = right - left, h = bottom - top, values = SHAPES[kind];
    const down = kind === 'ranked' || kind === 'dots';
    const step = (down ? h : w) / values.length;
    const marks = kind === 'line' ? [stroke(values.map((v, i) => [left + (w * i) / (values.length - 1), bottom - h * v]), shake)]
      : values.map((v, i) => {
        const gap = kind === 'histogram' ? 0.04 : 0.18;
        const a = (down ? top : left) + step * (i + gap), b = (down ? top : left) + step * (i + 1 - gap);
        if (kind === 'ranked') return stroke([[left, a], [left + w * v, a], [left + w * v, b], [left, b]], shake);
        if (kind === 'dots') return stroke([0, 1, 2, 3, 4, 5, 6].map((k) => [left + w * v + 5 * Math.cos(k * 1.05), (a + b) / 2 + 5 * Math.sin(k * 1.05)]), shake);
        return stroke([[a, bottom], [a, bottom - h * v], [b, bottom - h * v], [b, bottom]], shake);
      });
    return { axes: [stroke([[left, top], [left, bottom], [right, bottom]], shake)], marks };
  }, [kind, width, frame.height, frame.marginTop, frame.marginBottom]);
  return (
    <svg aria-hidden width={width} height={frame.height} className={cx('sketch', className)}>
      {axes.map((d) => <path key={d} d={d} pathLength={1} className="sketch-axis" />)}
      {marks.map((d, i) => <path key={i} d={d} pathLength={1} className="sketch-mark" style={{ animationDelay: `${i * (kind === 'line' ? 0 : 90)}ms`, animationDuration: kind === 'line' ? '1.6s' : undefined }} />)}
    </svg>
  );
}

/** A number that isn't known yet. */
export const Shimmer = ({ className }: { className?: string }) => <span aria-hidden className={cx('shimmer inline-block h-4 rounded', className)} />;

/** The dashboard while the file is read: what is coming, where it will be, and what is happening now. */
export function LoadingDashboard({ progress }: { progress: string }) {
  const [ref, width] = useWidth<HTMLDivElement>(0);
  const two = width >= 600;
  const card = two ? (width - GAP) / 2 : width;
  return (
    <div ref={ref} className="space-y-4" aria-busy>
      <p role="status" className="flex h-7 items-center gap-2 text-xs text-ink-2">
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />{progress}
      </p>
      <div aria-hidden className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="kpi"><Shimmer className="h-2.5! w-20" /><Shimmer className="mt-2 block! h-5! w-28" /></div>)}
      </div>
      {width > 0 && (
        <div aria-hidden className={cx('grid gap-4', two && 'grid-cols-2')}>
          {(['line', 'bars', 'ranked', 'histogram'] as const).map((k) => (
            <div key={k} className="card px-4 pb-4 pt-3"><Shimmer className="mb-3 h-3! w-36" /><Sketch kind={k} width={Math.max(160, card - 34)} frame={PLOT_FRAME} /></div>
          ))}
        </div>
      )}
    </div>
  );
}
