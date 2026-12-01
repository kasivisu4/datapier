// The compiler: Chart spec → a resolved chart shape, checked against the data's field types.
// Roles come from the Brief, measures from the pack, fields from the profile. When something doesn't fit,
// it says how to fix it, so the model (or a person) can try again. Pure: no DOM, no I/O.
import type { Brief } from '../core/types';
import type { Measure } from '../core/pack';
import { quoteIdent } from '../core/pack';
import type { FieldInfo } from '../core/semantic';
import { hasNumber, refKind, refName, type Aggregate, type Channel, type ChartSpec, type Note } from '../core/chartSpec';
import type { ChartShape, Dim, ShapeNotes } from '../core/chartShape';

export interface CompileContext {
  brief: Brief;
  measures: Measure[];
  /** Semantic types of the view's columns. When empty, type checks are skipped. */
  fields: Record<string, FieldInfo>;
  /** The view charts read: needed for values shown relative to the overall value. */
  view?: string;
}

/** How the chart is drawn, read off the spec: the category channel's order and limit, and the look. */
export interface DrawLook {
  topN?: number;
  sort?: 'value' | 'label';
  scale?: 'linear' | 'log';
  labels?: 'auto' | 'rotate' | 'hide';
  size?: 'half' | 'full';
}

export type Compiled =
  | { ok: true; shape: ChartShape; look: DrawLook; uses: string[] }
  /** `missing` names what the chart needs but the data no longer has; otherwise it's a mistake in the spec. */
  | { ok: false; error: string; missing?: string };

type Resolved =
  | { kind: 'dim'; expr: Dim; column: string; info?: FieldInfo; label: string; uses: string[] }
  | { kind: 'value'; sql: string; label: string; count: boolean; uses: string[]; overall?: string; relative?: boolean; base?: string };

class SpecError extends Error {
  constructor(message: string, public missing?: string) { super(message); }
}

const AGG_SQL: Record<Aggregate, (col: string) => string> = {
  count: (c) => `count(${c})`,
  sum: (c) => `sum(${c})`,
  mean: (c) => `avg(${c})`,
  median: (c) => `median(${c})`,
  min: (c) => `min(${c})`,
  max: (c) => `max(${c})`,
  distinct: (c) => `count(DISTINCT ${c})`,
};
const AGG_LABEL: Record<Aggregate, string> = { count: 'Count of', sum: 'Total', mean: 'Average', median: 'Median', min: 'Lowest', max: 'Highest', distinct: 'Distinct' };

function resolve(ch: Channel, ctx: CompileContext, where: string): Resolved {
  const r = resolveRef(ch, ctx, where);
  if (r.kind !== 'value') {
    if (ch.relative) throw new SpecError(`${where}: relative works on a value (a measure, or a column with an aggregate), not on a category.`);
    return r;
  }
  // The same SQL over the whole view is the overall value: a reference line, or the zero of a difference.
  const overall = ctx.view ? `(SELECT ${r.sql} FROM ${quoteIdent(ctx.view)})` : undefined;
  if (!ch.relative) return { ...r, overall, base: r.sql };
  if (!overall) throw new SpecError(`${where}: relative needs the view's name.`);
  return { ...r, sql: `(${r.sql}) - ${overall}`, label: ch.label ?? `${r.label} vs overall`, count: false, overall, relative: true, base: r.sql };
}

function resolveRef(ch: Channel, ctx: CompileContext, where: string): Resolved {
  const kind = refKind(ch);
  const name = refName(ch);
  if (kind === 'measure') {
    const m = ctx.measures.find((x) => x.id === name);
    if (!m) throw new SpecError(`${where} uses the measure "${name}", which isn't available. Measures: ${ctx.measures.map((x) => x.id).join(', ') || 'none'}.`, name);
    return { kind: 'value', sql: m.sql, label: ch.label ?? m.axis ?? m.label, count: m.unit === 'count', uses: m.uses };
  }
  let column: string;
  const uses: string[] = [];
  if (kind === 'role') {
    const f = ctx.brief.fields[name];
    if (!f || f.kind !== 'role') throw new SpecError(`${where} uses the role "${name}", which this Brief doesn't have.`, name);
    if (!f.value) throw new SpecError(`${where} uses ${f.label.toLowerCase()}, which isn't set in the Brief.`, f.label);
    column = f.value;
    uses.push(name);
  } else {
    column = name;
  }
  const known = Object.keys(ctx.fields).length > 0;
  const info = ctx.fields[column];
  if (known && !info) throw new SpecError(`${where} uses "${column}", which this data doesn't have.`, column);

  if (ch.aggregate) {
    const numeric = !info || info.type === 'number' || info.type === 'flag';
    if (!numeric && !['count', 'distinct', 'min', 'max'].includes(ch.aggregate)) {
      throw new SpecError(`${where}: "${column}" is a ${info!.type}, so it can't be ${ch.aggregate === 'mean' ? 'averaged' : 'summed'}. Use count or distinct, or a number column.`);
    }
    return { kind: 'value', sql: AGG_SQL[ch.aggregate](quoteIdent(column)), label: ch.label ?? `${AGG_LABEL[ch.aggregate]} ${column}`, count: ch.aggregate === 'count' || ch.aggregate === 'distinct', uses };
  }
  let expr: Dim = column;
  if (ch.time) {
    if (info && info.type !== 'time') throw new SpecError(`${where}: "${column}" isn't a date, so it can't be grouped by ${ch.time}.`);
    expr = { sql: `date_trunc('${ch.time}', ${quoteIdent(column)})` };
  }
  return { kind: 'dim', expr, column, info, label: ch.label ?? column, uses };
}

const shapeLook = (spec: ChartSpec, cat?: Channel): DrawLook => ({
  ...(cat?.top !== undefined ? { topN: cat.top } : {}),
  ...(cat?.sort ? { sort: cat.sort } : {}),
  ...spec.look,
});

export function compile(spec: ChartSpec, ctx: CompileContext): Compiled {
  const out = compileBase(spec, ctx);
  if (!out.ok || !spec.notes?.length) return out;
  try {
    return { ...out, shape: { ...out.shape, notes: resolveNotes(spec.notes, out.shape) } };
  } catch (e) {
    if (e instanceof SpecError) return { ok: false, error: e.message };
    throw e;
  }
}

const CATEGORY_SHAPES = new Set(['bar-by-category', 'ranked-bars', 'dot-plot']);

/** Check notes against the chart they sit on, and say where each line goes as SQL. */
function resolveNotes(notes: Note[], shape: ChartShape): ShapeNotes {
  const out: ShapeNotes = { callouts: [], lines: [] };
  const value = shape.type === 'bar-by-category' || shape.type === 'line-over-time' ? shape.y : shape.type === 'histogram' ? null : shape.x;
  const relative = !!shape.overall?.relative;
  for (const n of notes) {
    if (n.kind !== 'line' && !CATEGORY_SHAPES.has(shape.type)) throw new SpecError('Highlights and callouts work on charts of categories (bars or dots). Use a line on this chart instead.');
    const text = n.kind === 'callout' ? n.text : n.kind === 'line' ? n.label : '';
    if (hasNumber(text)) throw new SpecError(`Notes can't contain numbers ("${text}"): every number on a chart comes from the data. Use a highlight, which prints the values, or write the note without the number.`);
    if (text.length > 40) throw new SpecError(`Keep notes short (at most 40 characters): "${text}".`);
    if (n.kind === 'highlight') {
      if (!n.top && !n.bottom && !n.categories?.length) throw new SpecError('A highlight needs top, bottom, or categories.');
      out.highlight = { ...out.highlight, ...n };
    } else if (n.kind === 'callout') {
      out.callouts.push({ category: n.category, text: n.text });
    } else {
      if (n.value === 'overall' && !value) throw new SpecError('This chart has no value axis with an overall value. Give the line a number.');
      // An aggregate over the view returns one row: one line, however many rows there are. On a chart of
      // differences, a line's value is still in the measure's own units ("a goal of 12"): it sits at its
      // difference from the overall value, and the overall value itself sits at zero.
      const at = n.value === 'overall' ? (relative ? 'min(0)' : value!) : relative ? `min(${Number(n.value)}) - (SELECT ${shape.overall!.sql} FROM ${shape.overall!.view})` : `min(${Number(n.value)})`;
      out.lines.push({ sql: at, label: n.label });
    }
  }
  return out;
}

function compileBase(spec: ChartSpec, ctx: CompileContext): Compiled {
  try {
    const x = spec.x && resolve(spec.x, ctx, 'x');
    const y = spec.y && resolve(spec.y, ctx, 'y');
    const c = spec.color && resolve(spec.color, ctx, 'color');
    const group = c ? colorGroup(c) : {};
    // The value's plain aggregate over the whole view: the overall value the legend prints.
    const val = y?.kind === 'value' ? y : x?.kind === 'value' ? x : undefined;
    const ov = val?.kind === 'value' && val.base && ctx.view ? { overall: { sql: val.base, view: quoteIdent(ctx.view), ...(val.relative ? { relative: true } : {}) } } : {};
    const uses = [...new Set([...(x?.uses ?? []), ...(y?.uses ?? []), ...(c?.uses ?? [])])];
    switch (spec.mark) {
      case 'histogram': {
        if (!x || x.kind !== 'dim' || typeof x.expr !== 'string') throw new SpecError('A histogram needs one column on x, such as a number column, with no aggregate.');
        if (x.info && x.info.type !== 'number') throw new SpecError(`A histogram needs a number on x; "${x.column}" is a ${x.info.type}. Use mark "bar" to count each ${x.info.type}.`);
        return { ok: true, shape: { ...{ type: 'histogram', x: x.expr, xLabel: x.label }, ...group }, look: shapeLook(spec), uses };
      }
      case 'line': {
        if (!x || x.kind !== 'dim') throw new SpecError('A line needs a date on x.');
        if (x.info && x.info.type !== 'time') throw new SpecError(`A line needs a date on x; "${x.column}" is a ${x.info.type}. Use mark "bar".`);
        if (!y || y.kind !== 'value') throw new SpecError('A line needs a measure, or a field with an aggregate, on y.');
        return { ok: true, shape: { ...{ type: 'line-over-time', x: x.expr, y: y.sql, yLabel: y.label }, ...group, ...ov }, look: shapeLook(spec), uses };
      }
      case 'bar': {
        if (x?.kind === 'dim' && y?.kind === 'value') {
          return { ok: true, shape: { ...{ type: 'bar-by-category', x: x.expr, y: y.sql, yLabel: y.label }, ...group, ...ov, ...(y.relative ? { reference: { zero: true as const } } : {}) }, look: shapeLook(spec, spec.x), uses };
        }
        if (y?.kind === 'dim' && x?.kind === 'value') {
          return { ok: true, shape: { ...{ type: 'ranked-bars', y: y.expr, x: x.sql, xLabel: x.label, ...(x.count ? { count: true } : {}) }, ...group, ...ov, ...(x.relative ? { reference: { zero: true as const } } : {}) }, look: shapeLook(spec, spec.y), uses };
        }
        throw new SpecError(barFix(spec, x, y, ctx));
      }
      case 'point': {
        // A dot plot: categories down the left (whichever channel holds them), dots on a zoomed axis.
        const [dim, val] = x?.kind === 'dim' && y?.kind === 'value' ? [x, y] : y?.kind === 'dim' && x?.kind === 'value' ? [y, x] : [null, null];
        if (!dim || !val || dim.kind !== 'dim' || val.kind !== 'value') throw new SpecError(barFix(spec, x, y, ctx).replace('A bar chart', 'A dot plot'));
        if (dim.info?.type === 'time') throw new SpecError(`A dot plot compares categories; "${dim.column}" is a date. Use mark "line".`);
        // The overall value is the same aggregate over every row: one line, drawn from the view itself.
        const reference = val.relative ? { zero: true as const } : { sql: val.sql, label: 'Overall' };
        const cat = dim === x ? spec.x : spec.y;
        return { ok: true, shape: { ...{ type: 'dot-plot', y: dim.expr, x: val.sql, xLabel: val.label }, ...group, ...ov, ...(reference ? { reference } : {}) }, look: shapeLook(spec, cat), uses };
      }
      case 'number':
      case 'table':
        throw new SpecError(`A "${spec.mark}" is drawn from a query: use compileQuery.`);
    }
  } catch (e) {
    if (e instanceof SpecError) return { ok: false, error: e.message, ...(e.missing ? { missing: e.missing } : {}) };
    throw e;
  }
}

/**
 * A bar chart with no value, or no category: say exactly what to change. Two plain columns usually mean
 * one is a number that needs an aggregate, and a published measure may already be that number.
 */
function barFix(spec: ChartSpec, x: Resolved | undefined, y: Resolved | undefined, ctx: CompileContext): string {
  const base = 'A bar chart needs one category (no aggregate) and one value (a measure, or a column with an aggregate).';
  if (x?.kind === 'dim' && y?.kind === 'dim') {
    const [k, r] = y.info?.type === 'number' ? (['y', y] as const) : x.info?.type === 'number' ? (['x', x] as const) : [null, null];
    if (k && r) {
      const ch = spec[k]!;
      const ref = JSON.stringify({ ...ch, aggregate: 'mean' });
      const measures = ctx.measures.filter((m) => m.sql.includes(`"${r.column}"`)).map((m) => `{"measure":"${m.id}"} (${m.label})`);
      return `${base} "${r.column}" on ${k} is a number with no aggregate: use ${k}: ${ref}${measures.length ? `, or ${k}: ${measures.join(' or ')}` : ''}.`;
    }
  }
  if (x?.kind === 'value' && y?.kind === 'value') return `${base} Both x and y are values: put a category (a role or field with no aggregate) on one of them.`;
  return base;
}

/** A channel in words: "Average Citations", "Rows", "Publication date (year)". */
export function channelName(ch: Channel | undefined, ctx: CompileContext): string | undefined {
  if (!ch) return undefined;
  if ('measure' in ch) return ctx.measures.find((m) => m.id === ch.measure)?.label ?? ch.measure;
  // A field keeps its column name: role labels can be generic ("Main measure") and read worse.
  const base = 'role' in ch ? ctx.brief.fields[ch.role]?.label ?? ch.role : ch.field;
  const grain = ch.time ? ` (${ch.time})` : '';
  return ch.aggregate ? `${AGG_LABEL[ch.aggregate]} ${base}` : `${base}${grain}`;
}

/** A title that says what the chart shows, for when a change makes the old title wrong: "Average Citations by Domain". */
export function autoTitle(spec: ChartSpec, ctx: CompileContext): string | undefined {
  const name = (ch?: Channel) => channelName(ch, ctx);
  const isValue = (ch?: Channel) => !!ch && ('measure' in ch || !!ch.aggregate);
  const value = isValue(spec.y) ? spec.y : isValue(spec.x) ? spec.x : undefined;
  const dim = value === spec.y ? spec.x : value === spec.x ? spec.y : spec.x;
  const parts = spec.mark === 'histogram' ? [`Distribution of ${name(spec.x)}`] : [name(value) ?? 'Rows', dim && `by ${name(dim)}`];
  const color = spec.color ? ` and ${name(spec.color)}` : '';
  return parts.filter(Boolean).join(' ') + color || undefined;
}

/** Most groups a color channel may hold: the categorical palette has 8 validated hues, used in order. */
export const MAX_COLORS = 8;

function colorGroup(c: Resolved): { color: Dim; colorLabel: string } {
  if (c.kind !== 'dim') throw new SpecError('color needs a category (a column with no aggregate), to split the chart into groups.');
  if (c.info && c.info.type !== 'category' && c.info.type !== 'flag') throw new SpecError(`color needs a category; "${c.column}" is a ${c.info.type}.`);
  if (c.info?.distinct && c.info.distinct > MAX_COLORS) {
    throw new SpecError(`color can show at most ${MAX_COLORS} groups; "${c.column}" has ${c.info.distinct}. Put it on x or y instead, or color by a column with fewer values.`);
  }
  return { color: c.expr, colorLabel: c.label };
}

/**
 * Number and table charts are drawn from a query rather than a Mosaic plot. Each channel without an
 * aggregate becomes a column to group by, and each value becomes a column. A table is ordered by its
 * first value, largest first, and shows at most `top` rows (50 by default).
 */
export function compileQuery(spec: ChartSpec, ctx: CompileContext, view: string): { ok: true; sql: string; uses: string[] } | { ok: false; error: string; missing?: string } {
  try {
    const parts = (['x', 'y', 'color'] as const).flatMap((k) => (spec[k] ? [{ k, ch: spec[k]!, r: resolve(spec[k]!, ctx, k) }] : []));
    const dims = parts.filter((p) => p.r.kind === 'dim');
    const values = parts.filter((p) => p.r.kind === 'value');
    const uses = [...new Set(parts.flatMap((p) => p.r.uses))];
    const col = (sql: string, label: string) => `${sql} AS ${quoteIdent(label)}`;
    const dimSql = (d: (typeof parts)[number]) => (d.r.kind === 'dim' ? (typeof d.r.expr === 'string' ? quoteIdent(d.r.expr) : d.r.expr.sql) : '');
    if (spec.mark === 'number') {
      if (dims.length || values.length !== 1) throw new SpecError('A number shows one value: a measure, or a column with an aggregate, and nothing to group by.');
      const v = values[0].r as Extract<Resolved, { kind: 'value' }>;
      return { ok: true, sql: `SELECT ${col(v.sql, v.label)} FROM ${quoteIdent(view)}`, uses };
    }
    if (spec.mark !== 'table') throw new SpecError(`A "${spec.mark}" is drawn as a chart, not a query.`);
    const cols = [
      ...dims.map((d) => col(dimSql(d), d.r.label)),
      ...(values.length ? values.map((v) => col((v.r as Extract<Resolved, { kind: 'value' }>).sql, v.r.label)) : [col('count(*)', 'Rows')]),
    ];
    const top = parts.find((p) => p.r.kind === 'dim' && p.ch.top)?.ch.top;
    const group = dims.length ? ' GROUP BY ALL' : '';
    const order = dims.length ? ` ORDER BY ${dims.length + 1} DESC` : '';
    return { ok: true, sql: `SELECT ${cols.join(', ')} FROM ${quoteIdent(view)}${group}${order} LIMIT ${top || 50}`, uses };
  } catch (e) {
    if (e instanceof SpecError) return { ok: false, error: e.message, ...(e.missing ? { missing: e.missing } : {}) };
    throw e;
  }
}

/** The view settings a shape can draw (see the tile menu and tile Tools). */
export const DRAW_OPTIONS: Record<ChartShape['type'], ('scale' | 'topN' | 'sort' | 'labels' | 'dots' | 'relative')[]> = {
  'line-over-time': ['scale', 'labels'],
  'bar-by-category': ['scale', 'topN', 'sort', 'labels', 'dots', 'relative'],
  'ranked-bars': ['scale', 'topN', 'labels', 'dots', 'relative'],
  'dot-plot': ['topN', 'labels', 'dots', 'relative'],
  histogram: ['scale', 'labels'],
};
