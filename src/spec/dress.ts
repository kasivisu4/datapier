// The last touch on a drawn chart: how its axis labels and tooltips are written. A Mosaic spec is data, so it can only name
// a d3 number format, and those say "500Y" or "5e+26" for what people read as 5×10²⁶. The spec keeps a d3 format,
// so it still works elsewhere; here the app's own labels replace it before the chart is drawn.
import { readable, tick } from '../core/number';
import { periodLabels, periodName, periodOfFormat, type Period } from '../core/period';

interface Plot {
  marks?: { channels?: { channel: string; value?: unknown }[]; plotSpecs?(): { options?: Record<string, unknown> }[] }[];
  getAttribute(name: string): unknown; setAttribute(name: string, value: unknown, options?: { silent: boolean }): boolean;
}

/** What a row with no value in the category column is called on an axis. */
export const BLANK = '(blank)';

let pen: CanvasRenderingContext2D | null = null;
/** Text cut to a width in pixels, with an ellipsis. The whole name is in the tooltip. */
function fit(text: string, room: number): string {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return text;
  pen.font = `11px ${getComputedStyle(document.body).fontFamily}`;
  if (pen.measureText(text).width <= room) return text;
  let keep = text.length;
  while (keep > 1 && pen.measureText(`${text.slice(0, keep)}…`).width > room) keep--;
  return `${text.slice(0, keep).trimEnd()}…`;
}

/**
 * Labels for bars that are dates: as many as fit side by side, the year only where it changes. Turned, or down
 * the left, each is a full name.
 */
function dateLabels(plot: Plot, ch: 'x' | 'y', unit: Period) {
  const margin = (k: string, d: number) => Number(plot.getAttribute(k) ?? d);
  const turned = ch === 'y' || !!plot.getAttribute('xTickRotate');
  let labels: string[] = [];
  return (v: unknown, i: number, all: ArrayLike<unknown>) => {
    if (!(v instanceof Date)) return BLANK;
    if (i === 0 || labels.length !== all.length) {
      const dates = Array.from(all, (d) => (d instanceof Date ? d : new Date(NaN)));
      // Read at draw time, so a resized chart gets as many as it has room for now.
      const room = ch === 'y' ? margin('height', 300) - margin('marginTop', 20) - margin('marginBottom', 30) : margin('width', 400) - margin('marginLeft', 52) - 20;
      const each = turned ? 14 : unit === 'week' || unit === 'day' || unit === 'each' ? 46 : 34;
      const step = Math.max(1, Math.ceil((each * dates.length) / room));
      labels = turned ? dates.map((d, k) => (k % step ? '' : periodName(d, unit))) : periodLabels(dates, unit, step);
    }
    return labels[i];
  };
}

/** An axis without a title would be called "x" in a tooltip. Plot takes the name from the values themselves, so they are given one. */
function nameTips(mark: NonNullable<Plot['marks']>[number]) {
  const names = (mark.channels?.find((c) => c.channel === 'tip')?.value as { names?: Record<string, string> } | undefined)?.names;
  const specs = mark.plotSpecs?.bind(mark);
  if (!names || !specs) return;
  mark.plotSpecs = () => {
    const made = specs();
    for (const { options } of made) for (const [ch, name] of Object.entries(names)) {
      const values = options?.[ch];
      if (values && typeof values === 'object' && Object.isExtensible(values)) (values as { label?: string }).label = name;
    }
    return made;
  };
}

/** Give every plot in `element` readable axis labels. Call it right after `astToDOM`, before the queries return. */
export function dressAxes(element: Element): void {
  for (const el of [element, ...element.querySelectorAll('.plot')]) {
    const plot = (el as unknown as { value?: Plot }).value;
    if (!plot?.getAttribute || !plot.setAttribute) continue;
    for (const { value } of plot.marks?.flatMap((m) => m.channels ?? []).filter((c) => c.channel === 'tip') ?? []) {
      const format = (value as { format?: Record<string, unknown> } | null)?.format;
      for (const ch of ['x', 'y']) if (format?.[ch] === '.3~e' || format?.[ch] === ',.2~f') format[ch] = (v: unknown) => readable(Number(v));
    }
    for (const m of plot.marks ?? []) nameTips(m);
    for (const ch of ['x', 'y'] as const) {
      const format = plot.getAttribute(`${ch}TickFormat`);
      const scale = plot.getAttribute(`${ch}Scale`);
      const set = (f: (v: never) => string) => plot.setAttribute(`${ch}TickFormat`, f, { silent: true });
      if (format === '~s' || format === '~e' || (format === undefined && (scale === 'symlog' || scale === 'log'))) set((v: number) => tick(Number(v), format === '~e'));
      else if (periodOfFormat(format)) plot.setAttribute(`${ch}TickFormat`, dateLabels(plot, ch, periodOfFormat(format)!), { silent: true });
      // Only category axes drop their tick marks (see axes.ts).
      else if (format === undefined && plot.getAttribute(`${ch}TickSize`) === 0) {
        const room = ch === 'y' ? Number(plot.getAttribute('marginLeft') ?? 90) - 8 : Infinity;
        set((v: unknown) => (v == null || v === '' ? BLANK : fit(String(v), room)));
      }
    }
  }
}
