// The compiler: Chart spec → a resolved chart shape, checked against the data's field types.
// Roles come from the Brief, measures from the pack, fields from the profile. When something doesn't fit,
// it says how to fix it, so the model (or a person) can try again. Pure: no DOM, no I/O.
import type { Brief } from '../core/types';
import type { Measure } from '../core/pack';
import { quoteIdent } from '../core/pack';
import { dateTextSql, quantileContSql, truncSql } from '../core/dialect';
import type { FieldInfo } from '../core/semantic';
import { drawnSpec, hasNumber, isRamp, isValue, MAX_ON_CHART, refKind, refName, type Aggregate, type Channel, type ChartSpec, type Note, type Look, type Scales } from '../core/chartSpec';
import { isNumeric, MAX_COLORS } from '../core/chartEdit';
import { FilterError, filterColumn, filterWhere } from '../core/filter';
import type { QuestionChart } from '../core/questionSpec';
import { coarser, type Period } from '../core/period';
import type { ChartShape, ColorGroup, Dim, Overall, ShapeNotes } from '../core/chartShape';

export interface CompileContext {
  brief: Brief;
  measures: Measure[];
  /** Semantic types of the view's columns. When empty, type checks are skipped. */
  fields: Record<string, FieldInfo>;
  /** The view charts read: needed for values shown relative to the overall value. */
  view?: string;
}

/** How the chart is drawn, read off the spec: the category channel's order and limit, and the look. */
export interface DrawLook extends Pick<Look, 'hue' | 'area' | 'curve' | 'grid' | 'as'> {
  topN?: number;
  sort?: 'value' | 'label';
  scales?: Scales;
  labels?: 'auto' | 'rotate' | 'hide';
}

export type Compiled =
  | { ok: true; shape: ChartShape; look: DrawLook; uses: string[] }
  /** `missing` names what the chart needs but the data no longer has; otherwise it's a mistake in the spec. */
  | { ok: false; error: string; missing?: string };

type Resolved =
  | { kind: 'dim'; expr: Dim; column: string; info?: FieldInfo; label: string; uses: string[]; period?: Period }
  | { kind: 'value'; sql: string; label: string; count: boolean; uses: string[]; perCategory?: boolean; /** Its parts add up to the whole. */ adds?: boolean; percent?: true; written?: Overall['written']; relative?: boolean; overall?: Overall };

/** What can stand for a number on a chart. */
const NUMBERS = 'a measure, or a column with an aggregate (such as "count", "sum" or "mean")';

class SpecError extends Error {
  constructor(message: string, public missing?: string) { super(message); }
}

const AGG_SQL: Record<Aggregate, (col: string) => string> = {
  count: (c) => `count(${c})`,
  sum: (c) => `sum(${c})`,
  mean: (c) => `avg(${c})`,
  median: (c) => quantileContSql(c, 0.5),
  min: (c) => `min(${c})`,
  max: (c) => `max(${c})`,
  distinct: (c) => `count(DISTINCT ${c})`,
};
/**
 * Whether an aggregate asks for something else than the measure it is written on: "mean" of a total would draw
 * the total under a title that says average.
 */
export const changesMeasure = (measureSql: string, aggregate: Aggregate) => !measureSql.replace(/^\(+/, '').startsWith(AGG_SQL[aggregate]('').split('(')[0] + '(');

/** The mean of a true/false column is how often it is true. Rows where it isn't known are left out, not counted as false. */
const rateSql = (col: string) => `100.0 * avg(CASE WHEN ${col} THEN 1.0 WHEN NOT ${col} THEN 0.0 END)`;
const isRate = (ch: Channel, ctx: CompileContext) => ch.aggregate === 'mean' && !('measure' in ch) && !!ctx.fields['role' in ch ? ctx.brief.fields[ch.role]?.value ?? '' : ch.field]?.bool;

/** Whether a channel's values are percentages: a share, a measure that is a rate, or how often a column is true. */
export const isPercent = (ch: Channel, ctx: CompileContext) => !!ch.share || isRate(ch, ctx) || ('measure' in ch && ctx.measures.find((m) => m.id === ch.measure)?.unit === '%');

/** What a column holds, in words. */
const HOLDS: Record<FieldInfo['type'], string> = { time: 'dates', number: 'numbers', category: 'names, not numbers', id: 'a different value in nearly every row', flag: 'two values' };

/** Over every row these give a total or an extreme, so every category would sit on one side of it. */
const PER_CATEGORY = new Set<Aggregate>(['count', 'sum', 'distinct', 'min', 'max']);
const AGG_LABEL: Record<Aggregate, string> = { count: 'Count of', sum: 'Total', mean: 'Average', median: 'Median', min: 'Lowest', max: 'Highest', distinct: 'Distinct' };

const dimSql = (d: Dim) => (typeof d === 'string' ? quoteIdent(d) : d.sql);

function resolve(ch: Channel, ctx: CompileContext, where: string, spec: ChartSpec): Resolved {
  const plain = resolveRef(ch, ctx, where);
  const r = ch.share ? shareOf(plain, ch, ctx, where, spec) : plain;
  if (r.kind !== 'value') {
    if (ch.relative) throw new SpecError(`${where}: only a number can be compared with the average, and this is a group. Put relative on the number.`);
    return r;
  }
  // The same SQL over the whole view is the overall value. A sum or count compares with its average per
  // category instead. Either way it is one value: the average line, or the zero of a difference.
  const overall: Overall | undefined = ctx.view ? { sql: r.sql, view: quoteIdent(ctx.view), ...(r.percent ? { percent: r.percent } : {}), ...(r.written ? { written: r.written } : {}) } : undefined;
  if (ch.relative && !overall) throw new SpecError(`${where}: relative needs the view's name.`);
  const each = overall && r.perCategory ? averagePerCategory(r.sql, overall.view, spec, ctx, !!ch.relative) : undefined;
  const average = each && { ...each, ...(r.percent ? { percent: r.percent } : {}), ...(r.written ? { written: r.written } : {}) };
  if (!ch.relative) return { ...r, overall: average ?? overall };
  const zero = (average ?? overall)!;
  return {
    ...r, sql: `(${r.sql}) - (SELECT ${zero.sql} FROM ${zero.view})`, label: ch.label ?? `${r.label} vs ${average ? 'average' : 'overall'}`,
    count: false, overall: { ...zero, relative: true }, relative: true,
  };
}

/** A count or sum as a percent of the total over every row the chart reads. */
function shareOf(r: Resolved, ch: Channel, ctx: CompileContext, where: string, spec: ChartSpec): Resolved {
  if (r.kind !== 'value' || !r.adds) throw new SpecError(`${where}: share works on a count or a sum, whose parts add up to a total.`);
  if (ch.relative) throw new SpecError(`${where}: give share or relative, not both.`);
  if (spec.mark === 'number') throw new SpecError(`${where}: one number has no parts, so its share would always be 100%. Use a bar chart or table over the column the parts come from, and no filter for that column.`);
  if (!ctx.view) throw new SpecError(`${where}: share needs the view's name.`);
  const { written: _, ...rest } = r;
  // The measure's own name: its axis may be a unit, such as millions of dollars.
  const of = 'measure' in ch ? ctx.measures.find((m) => m.id === ch.measure)!.label : r.label;
  return { ...rest, sql: `100.0 * (${r.sql}) / nullif((SELECT ${r.sql} FROM ${quoteIdent(ctx.view)}), 0)`, label: ch.label ?? `Share of ${of.charAt(0).toLowerCase()}${of.slice(1)} (%)`, count: false, percent: true };
}

/**
 * What a sum or count is compared with: its average over the chart's categories (every one, not only those
 * shown). The total would put every category below zero. Rows with no category aren't drawn, so they don't count.
 * Colors stack on a bar, so a bar's height is its whole category: its average line leaves color out.
 */
function averagePerCategory(sql: string, view: string, spec: ChartSpec, ctx: CompileContext, relative: boolean): Overall | undefined {
  const stacked = spec.mark === 'bar' && !relative;
  const dims = (['x', 'y', ...(stacked ? [] : ['color' as const])] as const).flatMap((k) => {
    const d = spec[k] && resolveRef(spec[k]!, ctx, k);
    return d?.kind === 'dim' ? [d] : [];
  });
  if (!dims.length) return undefined;
  const by = dims.map((d) => dimSql(d.expr));
  return {
    sql: 'avg(v)',
    view: `(SELECT ${sql} AS v FROM ${view} WHERE ${by.map((d) => `${d} IS NOT NULL`).join(' AND ')} GROUP BY ${by.join(', ')})`,
    per: dims.map((d) => d.label).join(' and '),
  };
}

function resolveRef(ch: Channel, ctx: CompileContext, where: string): Resolved {
  const kind = refKind(ch);
  const name = refName(ch);
  if (kind === 'measure') {
    const m = ctx.measures.find((x) => x.id === name);
    if (!m) throw new SpecError(`${where} uses the measure "${name}", which isn't available. Measures: ${ctx.measures.map((x) => x.id).join(', ') || 'none'}.`, name);
    return { kind: 'value', sql: m.sql, label: ch.label ?? m.axis ?? m.label, count: m.unit === 'count', perCategory: m.additive, adds: m.additive, ...(m.unit === '%' ? { percent: true as const } : {}), ...(m.written ? { written: m.written } : {}), uses: m.uses };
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
    if (info?.bool && ch.aggregate === 'mean') return { kind: 'value', sql: rateSql(quoteIdent(column)), label: ch.label ?? `${column} rate (%)`, count: false, percent: true, uses };
    if (info?.bool && ch.aggregate === 'sum') return { kind: 'value', sql: `count(*) FILTER (WHERE ${quoteIdent(column)})`, label: ch.label ?? `Total ${column}`, count: true, perCategory: true, adds: true, uses };
    const numeric = !info || isNumeric(info);
    if (!numeric && !['count', 'distinct', 'min', 'max'].includes(ch.aggregate)) {
      throw new SpecError(`${where}: "${column}" holds ${HOLDS[info!.type]}, so it can't be ${ch.aggregate === 'mean' ? 'averaged' : ch.aggregate === 'median' ? 'given a median' : 'summed'}. Use "count" for how many rows, "distinct" for how many different values, or a number column.`);
    }
    return { kind: 'value', sql: AGG_SQL[ch.aggregate](quoteIdent(column)), label: ch.label ?? `${AGG_LABEL[ch.aggregate]} ${column}`, count: ch.aggregate === 'count' || ch.aggregate === 'distinct', perCategory: PER_CATEGORY.has(ch.aggregate), adds: ch.aggregate === 'count' || ch.aggregate === 'sum', uses };
  }
  let expr: Dim = column;
  if (ch.time) {
    if (info && info.type !== 'time') throw new SpecError(`${where}: "${column}" isn't a date, so it can't be grouped by ${ch.time}.`);
    expr = { sql: truncSql(ch.time, quoteIdent(column)) };
  }
  return { kind: 'dim', expr, column, info, label: ch.label ?? column, uses, ...(info?.type === 'time' ? { period: ch.time ? coarser(ch.time, info.grain) : info.grain ?? 'each' } : {}) };
}

const shapeLook = (spec: ChartSpec, cat?: Channel): DrawLook => ({
  ...(cat?.top !== undefined ? { topN: cat.top } : {}),
  ...(cat?.sort ? { sort: cat.sort } : {}),
  ...spec.look,
  ...(spec.scales ? { scales: spec.scales } : {}),
});

export function compile(base: ChartSpec, ctx: CompileContext): Compiled {
  const spec = drawnSpec(base);
  const out = compileBase(spec, ctx);
  if (!out.ok) return out;
  try {
    checkScales(spec);
    if (!spec.notes?.length) return out;
    return { ...out, shape: { ...out.shape, notes: resolveNotes(spec.notes, out.shape) } };
  } catch (e) {
    if (e instanceof SpecError) return { ok: false, error: e.message };
    throw e;
  }
}

/** Scales that can't be drawn, or would mislead: each says what to do instead. */
function checkScales({ mark, scales, color, look, x, y }: ChartSpec) {
  if (look?.as === 'list') {
    if (mark !== 'bar') throw new SpecError(`Only a bar chart can be drawn as a list; this one is a ${mark === 'point' ? 'dot plot' : mark}. Set mark "bar" too, or look.as null.`);
    if (color) throw new SpecError('A list has one value per category, so it can\'t have color groups. Set color to null, or look.as null.');
    if (x?.relative || y?.relative) throw new SpecError('A list shows each value as it is. Drop relative, or set look.as null.');
  }
  const { value, rows, color: colors } = scales ?? {};
  const { min, max } = value ?? {};
  if (min != null && max != null && min >= max) throw new SpecError(`The value axis can't run from ${min} to ${max}: min must be below max.`);
  if (mark === 'bar' && ((min ?? 0) > 0 || (max ?? 1) <= 0 || value?.zero === false)) throw new SpecError('Bars always start at zero, because their length is the value. To start the axis higher, use mark "point" or "line".');
  if (mark === 'histogram' && (min != null || max != null)) throw new SpecError('A histogram takes its range from the data. Zoom in on it, or filter the column, to see a part.');
  if (rows?.type && rows.type !== 'linear' && mark !== 'histogram') throw new SpecError('Only a histogram has a rows axis. Use scales.value.');
  if ((rows?.max ?? 1) <= 0) throw new SpecError('The rows axis starts at zero, so its max must be above it.');
  if (colors?.scheme) {
    if (!color) throw new SpecError('A color scheme needs something on color. For one color, use look.hue.');
    if (isRamp(colors.scheme) !== isValue(color)) throw new SpecError(isValue(color) ? `"${colors.scheme}" is for groups. Color by a number takes a scheme from low to high, such as blues or viridis.` : `"${colors.scheme}" runs from low to high, for coloring by a number. Groups take a scheme such as observable10 or tableau10.`);
  }
}

const CATEGORY_SHAPES = new Set(['bar-by-category', 'ranked-bars', 'dot-plot']);

/** Check notes against the chart they sit on, and say where each line goes as SQL. */
function resolveNotes(notes: Note[], shape: ChartShape): ShapeNotes {
  const out: ShapeNotes = { callouts: [], lines: [] };
  const value = shape.type === 'bar-by-category' || shape.type === 'line-over-time' ? shape.y : shape.type === 'histogram' ? null : shape.x;
  const relative = !!shape.overall?.relative;
  for (const n of notes) {
    if (n.kind === 'text') {
      // Drawn over the chart (ui/ChartWords.tsx), so there is nothing to work out.
      if (hasNumber(n.text)) throw new SpecError(`Notes can't contain numbers ("${n.text}"): every number on a chart comes from the data. Write the text without the number.`);
      if (n.text.length > MAX_ON_CHART) throw new SpecError(`Keep text on a chart short (at most ${MAX_ON_CHART} characters). For more, put a text block beside the chart.`);
      continue;
    }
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
      if (n.value === 'overall') {
        out.average = n.label;
        continue;
      }
      // An aggregate over the view returns one row: one line, however many rows there are. On a chart of
      // differences, a line's value is still in the measure's own units ("a goal of 12"): it sits at its
      // difference from the overall value.
      const at = relative ? `min(${Number(n.value)}) - (SELECT ${shape.overall!.sql} FROM ${shape.overall!.view})` : `min(${Number(n.value)})`;
      out.lines.push({ sql: at, label: n.label });
    }
  }
  return out;
}

/** What a person calls a category or a date: its name in the Brief, or its column's, written as words. */
function nameOf(ch: Channel, dim: { column: string; info?: FieldInfo }, ctx: CompileContext): string {
  // The dashboard's own month column has a longer name than what it holds.
  const unit = dim.info?.type === 'time' && /_(year|quarter|month|week|day)$/.exec(dim.column)?.[1];
  const name = ch.label ?? (refKind(ch) === 'role' ? ctx.brief.fields[refName(ch)]?.label : undefined) ?? (unit || dim.column.replace(/_/g, ' ').trim());
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function compileBase(spec: ChartSpec, ctx: CompileContext): Compiled {
  try {
    const x = spec.x && resolve(spec.x, ctx, 'x', spec);
    const y = spec.y && resolve(spec.y, ctx, 'y', spec);
    const c = spec.color && resolve(spec.color, ctx, 'color', spec);
    const when = [x, y].find((r) => r?.kind === 'dim' && r.info?.type === 'time') as Extract<Resolved, { kind: 'dim' }> | undefined;
    const along = spec.mark === 'histogram' ? undefined : [x, y].find((r) => r?.kind === 'dim');
    const group = { ...(c ? colorGroup(c, spec.mark) : {}), ...(when ? { period: when.period } : {}), ...(along?.kind === 'dim' ? { named: nameOf(spec.x === undefined || along !== x ? spec.y! : spec.x, along, ctx) } : {}) };
    // What the values are compared with: the chart's average line, or its zero line.
    const val = y?.kind === 'value' ? y : x?.kind === 'value' ? x : undefined;
    const ov = val?.kind === 'value' && val.overall ? { overall: val.overall } : {};
    const uses = [...new Set([...(x?.uses ?? []), ...(y?.uses ?? []), ...(c?.uses ?? [])])];
    switch (spec.mark) {
      case 'histogram': {
        if (!x || x.kind !== 'dim' || typeof x.expr !== 'string') throw new SpecError('A histogram shows how one number is spread: put a number column on x, with no aggregate.');
        if (x.info && x.info.type !== 'number') throw new SpecError(`A histogram needs numbers on x, and "${x.column}" holds ${HOLDS[x.info.type]}. Use mark "bar" to count the rows for each value.`);
        return { ok: true, shape: { ...{ type: 'histogram', x: x.expr, xLabel: x.label, ...(typeof spec.x?.bin === 'number' ? { bins: spec.x.bin } : {}) }, ...group }, look: shapeLook(spec), uses };
      }
      case 'line': {
        if (!x || x.kind !== 'dim') throw new SpecError('A line runs over time, so it needs a date on x.');
        if (x.info && x.info.type !== 'time') throw new SpecError(`A line needs a date on x, and "${x.column}" holds ${HOLDS[x.info.type]}. Use mark "bar".`);
        if (!y || y.kind !== 'value') throw new SpecError(`A line needs a number on y that can be worked out for each date: ${NUMBERS}.`);
        return { ok: true, shape: { ...{ type: 'line-over-time', x: x.expr, y: y.sql, yLabel: y.label }, ...group, ...ov }, look: shapeLook(spec), uses };
      }
      case 'bar': {
        if (x?.kind === 'dim' && y?.kind === 'value') {
          return { ok: true, shape: { ...{ type: 'bar-by-category', x: x.expr, y: y.sql, yLabel: y.label }, ...group, ...ov }, look: shapeLook(spec, spec.x), uses };
        }
        if (y?.kind === 'dim' && x?.kind === 'value') {
          return { ok: true, shape: { ...{ type: 'ranked-bars', y: y.expr, x: x.sql, xLabel: x.label, ...(x.count ? { count: true } : {}) }, ...group, ...ov }, look: shapeLook(spec, spec.y), uses };
        }
        throw new SpecError(barFix(spec, x, y, ctx));
      }
      case 'point': {
        // A dot plot: categories down the left (whichever channel holds them), dots on a zoomed axis.
        const [dim, val] = x?.kind === 'dim' && y?.kind === 'value' ? [x, y] : y?.kind === 'dim' && x?.kind === 'value' ? [y, x] : [null, null];
        if (!dim || !val || dim.kind !== 'dim' || val.kind !== 'value') throw new SpecError(barFix(spec, x, y, ctx).replace('A bar chart', 'A dot plot'));
        if (dim.info?.type === 'time') throw new SpecError(`A dot plot compares categories; "${dim.column}" is a date. Use mark "line".`);
        const cat = dim === x ? spec.x : spec.y;
        return { ok: true, shape: { ...{ type: 'dot-plot', y: dim.expr, x: val.sql, xLabel: val.label }, ...group, ...ov }, look: shapeLook(spec, cat), uses };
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
  const base = 'A bar chart compares groups by a number: it needs a column to group by, and a number for each group.';
  if (x?.kind === 'dim' && y?.kind === 'dim') {
    const flag = y.info?.bool ? (['y', y] as const) : x.info?.bool ? (['x', x] as const) : null;
    if (flag) return `${base} "${flag[1].column}" is true or false: for how often it is true, use ${flag[0]}: ${JSON.stringify({ ...spec[flag[0]]!, aggregate: 'mean' })}.`;
    const [k, r] = y.info?.type === 'number' ? (['y', y] as const) : x.info?.type === 'number' ? (['x', x] as const) : [null, null];
    if (k && r) {
      const ch = spec[k]!;
      const ref = JSON.stringify({ ...ch, aggregate: 'mean' });
      const measures = ctx.measures.filter((m) => m.sql.includes(`"${r.column}"`)).map((m) => `{"measure":"${m.id}"} (${m.label})`);
      return `${base} "${r.column}" on ${k} doesn't say how to combine its rows. For the average, use ${k}: ${ref}${measures.length ? `, or ${k}: ${measures.join(' or ')}` : ''}.`;
    }
    return `${base} "${x.column}" and "${y.column}" are both groups. Keep one of them, and on the other put ${NUMBERS}.`;
  }
  if (x?.kind === 'value' && y?.kind === 'value') return `${base} Both x and y are numbers here: put the column to group by on one of them, with no aggregate.`;
  const has = x ?? y;
  return has ? `${base} It has only ${has.kind === 'dim' ? `the groups: add ${NUMBERS}` : 'the number: add the column to group by, with no aggregate'}.` : base;
}

const roleName = (brief: Brief, role: string) => { const f = brief.fields[role]; return (f?.anyColumn && f.value) || f?.label || role; };

/** A channel in words: "Average Citations", "Rows", "Publication date (year)". */
export function channelName(ch: Channel | undefined, ctx: CompileContext): string | undefined {
  if (!ch) return undefined;
  if ('measure' in ch) return ctx.measures.find((m) => m.id === ch.measure)?.label ?? ch.measure;
  // A field keeps its column name, and so does a role whose label says nothing ("Main measure").
  const cut = 'field' in ch ? ctx.fields[ch.field]?.grain : undefined;
  // A pack's own month column is just "month" to a reader.
  const base = 'role' in ch ? roleName(ctx.brief, ch.role) : cut ?? ch.field;
  if (isRate(ch, ctx)) return `${base} rate`;
  const grain = ch.time && ch.time !== cut ? ` (${ch.time})` : '';
  return ch.aggregate ? `${AGG_LABEL[ch.aggregate]} ${base}` : `${base}${grain}`;
}

/** A title that says what the chart shows, for when a change makes the old title wrong: "Average Citations by Domain". */
export function autoTitle(spec: ChartSpec, ctx: CompileContext): string | undefined {
  const name = (ch?: Channel) => channelName(ch, ctx);
  const value = isValue(spec.y) ? spec.y : isValue(spec.x) ? spec.x : undefined;
  const dim = value === spec.y ? spec.x : value === spec.x ? spec.y : spec.x;
  const parts = spec.mark === 'histogram' ? [`Distribution of ${name(spec.x)}`] : [name(value) ?? 'Rows', dim && `by ${name(dim)}`];
  const color = spec.color ? `${isValue(spec.color) ? ', colored by' : ' and'} ${name(spec.color)}` : '';
  return parts.filter(Boolean).join(' ') + color || undefined;
}

function colorGroup(c: Resolved, mark: ChartSpec['mark']): ColorGroup {
  if (c.kind !== 'dim') {
    if (mark !== 'bar' && mark !== 'point') throw new SpecError('Only bars and dots can be colored by a number. On this chart, color splits it into groups: give it a column of names, with no aggregate.');
    if (c.relative) throw new SpecError('color shows a value as it is: leave out relative there.');
    return { shade: c.sql, colorLabel: c.label };
  }
  if (c.info && c.info.type !== 'category' && c.info.type !== 'flag') throw new SpecError(`color needs a column with a few names to tell apart, and "${c.column}" holds ${HOLDS[c.info.type]}.`);
  if (c.info?.distinct && c.info.distinct > MAX_COLORS) {
    throw new SpecError(`color can show at most ${MAX_COLORS} groups; "${c.column}" has ${c.info.distinct}. Put it on x or y instead, or color by a column with fewer values.`);
  }
  return { color: c.expr, colorLabel: c.label };
}

/** A date in a table, written as its period and still in order as text: 2014, 2014-Q2, 2014-06. */
function namedPeriod({ expr, period }: Extract<Resolved, { kind: 'dim' }>): string {
  const d = dimSql(expr);
  if (period === 'year') return dateTextSql(d, '%Y');
  if (period === 'quarter') return `${dateTextSql(d, '%Y')} || '-Q' || quarter(${d})`;
  if (period === 'month') return dateTextSql(d, '%Y-%m');
  return d;
}

/**
 * Number and table charts are drawn from a query rather than a Mosaic plot. Each channel without an
 * aggregate becomes a column to group by, and each value becomes a column. A table is ordered by its
 * first value, largest first, and shows at most `top` rows (50 by default). `whole`: every row there is, for an
 * answer, with `top` counting categories and not rows.
 */
export function compileQuery(base: ChartSpec, ctx: CompileContext, view: string, whole = false): { ok: true; sql: string; uses: string[] } | { ok: false; error: string; missing?: string } {
  const spec = drawnSpec(base);
  try {
    const parts = (['x', 'y', 'color'] as const).flatMap((k) => (spec[k] ? [{ k, ch: spec[k]!, r: resolve(spec[k]!, ctx, k, spec) }] : []));
    const dims = parts.filter((p) => p.r.kind === 'dim');
    const values = parts.filter((p) => p.r.kind === 'value');
    const uses = [...new Set(parts.flatMap((p) => p.r.uses))];
    const col = (sql: string, label: string) => `${sql} AS ${quoteIdent(label)}`;
    if (spec.mark === 'number') {
      if (dims.length || values.length !== 1) throw new SpecError(`A single number needs one thing to show and nothing to group by: ${NUMBERS}.`);
      const v = values[0].r as Extract<Resolved, { kind: 'value' }>;
      return { ok: true, sql: `SELECT ${col(v.sql, v.label)} FROM ${quoteIdent(view)}`, uses };
    }
    if (spec.mark !== 'table') throw new SpecError(`A "${spec.mark}" is drawn as a chart, not a query.`);
    const cols = [
      ...dims.map((d) => col(namedPeriod(d.r as Extract<Resolved, { kind: 'dim' }>), d.r.label)),
      ...(values.length ? values.map((v) => col((v.r as Extract<Resolved, { kind: 'value' }>).sql, v.r.label)) : [col('count(*)', 'Rows')]),
    ];
    const top = parts.find((p) => p.r.kind === 'dim' && p.ch.top)?.ch.top;
    const group = dims.length ? ' GROUP BY ALL' : '';
    // Dates read in order; anything else, largest first.
    const first = dims.findIndex((d) => (d.r as Extract<Resolved, { kind: 'dim' }>).period && !d.ch.top);
    const order = !dims.length ? '' : first >= 0 ? ` ORDER BY ${first + 1}` : ` ORDER BY ${dims.length + 1} DESC`;
    if (whole) return { ok: true, sql: wholeTable(cols, dims.map((d) => ({ top: d.ch.top, byName: d.ch.sort === 'label', sql: dimSql((d.r as Extract<Resolved, { kind: 'dim' }>).expr) })), first, view), uses };
    return { ok: true, sql: `SELECT ${cols.join(', ')} FROM ${quoteIdent(view)}${group}${order} LIMIT ${top || 50}`, uses };
  } catch (e) {
    if (e instanceof SpecError) return { ok: false, error: e.message, ...(e.missing ? { missing: e.missing } : {}) };
    throw e;
  }
}

/** A table of one group and one number, with what its share bars and its measured column need. */
export interface ShareTable {
  /** Columns `g` (the group), `v` (the number), `n` (its rows), `rows` (all rows), and `total` and `measured` where they apply. */
  sql: string;
  group: string;
  label: string;
  /** The groups add up to a whole, so each has a share of it. */
  adds: boolean;
  percent?: true;
  written?: Overall['written'];
  /** The columns the number is read from: a row without one of them isn't measured. None: every row is. */
  reads: string[];
}

/** Under this share of a group's rows with a value, its number says so. */
export const FEW_MEASURED = 50;

/** The share table behind a table chart with one group and at most one number, or null for any other table. */
export function compileShares(base: ChartSpec, ctx: CompileContext, view: string): ShareTable | null {
  const spec = drawnSpec(base);
  if (spec.mark !== 'table' || spec.color) return null;
  try {
    const parts = (['x', 'y'] as const).flatMap((k) => (spec[k] ? [{ ch: spec[k]!, r: resolve(spec[k]!, ctx, k, spec) }] : []));
    const dims = parts.filter((p) => p.r.kind === 'dim'), values = parts.filter((p) => p.r.kind === 'value');
    if (dims.length !== 1 || values.length > 1) return null;
    const dim = dims[0].r as Extract<Resolved, { kind: 'dim' }>;
    const value = values[0]?.r as Extract<Resolved, { kind: 'value' }> | undefined;
    const reads = value ? columnsRead(values[0].ch, ctx) : [];
    const adds = value ? !!value.adds && !value.relative && !value.percent : true;
    const measured = reads.length ? `, 100.0 * sum(CASE WHEN ${reads.map((c) => `${quoteIdent(c)} IS NOT NULL`).join(' AND ')} THEN 1 ELSE 0 END) / count(*) AS "measured"` : '';
    const sql = `SELECT ${namedPeriod(dim)} AS "g", ${value?.sql ?? 'count(*)'} AS "v", count(*) AS "n", CAST(sum(count(*)) OVER () AS DOUBLE) AS "rows"${adds ? `, CAST(sum(${value?.sql ?? 'count(*)'}) OVER () AS DOUBLE) AS "total"` : ''}${measured} FROM ${quoteIdent(view)} GROUP BY 1 ORDER BY ${dim.period && !dims[0].ch.top ? '1' : '2 DESC, 1'} LIMIT ${dims[0].ch.top || 50}`;
    return { sql, group: dim.label, label: value?.label ?? 'Rows', adds, reads, ...(value?.percent ? { percent: true as const } : {}), ...(value?.written ? { written: value.written } : {}) };
  } catch (e) {
    if (e instanceof SpecError) return null;
    throw e;
  }
}

/** The data's columns a number is read from: the channel's own, or the ones its measure's SQL names. */
function columnsRead(ch: Channel, ctx: CompileContext): string[] {
  if ('measure' in ch) {
    const sql = ctx.measures.find((m) => m.id === ch.measure)?.sql ?? '';
    return Object.keys(ctx.fields).filter((c) => sql.includes(quoteIdent(c)));
  }
  return ch.aggregate === 'count' ? [] : [filterColumn(ch, ctx.brief)];
}

/**
 * Every row of a table, in an order that is the same each time: dates and names in theirs, anything else by the first
 * value, largest first, and by name where values are equal.
 */
function wholeTable(cols: string[], dims: { sql: string; top?: number; byName: boolean }[], date: number, view: string): string {
  const from = quoteIdent(view);
  if (!dims.length) return `SELECT ${cols.join(', ')} FROM ${from}`;
  const value = cols[dims.length].replace(/ AS "(?:[^"]|"")*"$/, '');
  const top = dims.filter((d) => d.top).map((d) => `${d.sql} IN (SELECT ${d.sql} FROM ${from} GROUP BY 1 ORDER BY ${value} DESC, 1 LIMIT ${d.top})`);
  const named = date >= 0 ? date : dims.findIndex((d) => d.byName);
  const names = dims.map((_, i) => i).filter((i) => i !== named).map((i) => String(i + 1));
  const order = named >= 0 ? [String(named + 1), ...names] : [`${dims.length + 1} DESC`, ...names];
  return `SELECT ${cols.join(', ')} FROM ${from}${top.length ? ` WHERE ${top.join(' AND ')}` : ''} GROUP BY ALL ORDER BY ${order.join(', ')}`;
}

/** The rows a question asks about, when it names some. */
const ASKED = 'asked';

/**
 * A question as one query over the Brief's view: its groups and numbers, over the rows its own filters keep. It has to
 * be a chart that can be drawn, so that the answer can go on the dashboard as it is.
 */
export function compileQuestion(chart: QuestionChart, ctx: CompileContext, view: string): ReturnType<typeof compileQuery> {
  let where: string;
  try {
    where = filterWhere(chart.filter, ctx);
  } catch (e) {
    if (e instanceof FilterError) return { ok: false, error: `filter: ${e.message}` };
    throw e;
  }
  if (chart.x?.share || chart.y?.share) {
    for (const f of chart.filter ?? []) {
      const col = filterColumn(f, ctx.brief), own = [chart.x, chart.y].some((c) => c && !c.share && !('measure' in c) && !c.aggregate && filterColumn(c, ctx.brief) === col);
      if (own) return { ok: false, error: `filter: this is a share by "${col}", so it needs every value of "${col}": kept to some, they add up to 100% of themselves. Leave out the filter for "${col}", and name the one asked about in your message.` };
    }
  }
  const from = where ? ASKED : view, inside = { ...ctx, view: from };
  if (chart.mark !== 'number' && chart.mark !== 'table') {
    const drawn = compile(chart, inside);
    if (!drawn.ok) return drawn;
  }
  const q = compileQuery({ ...chart, mark: chart.mark === 'number' ? 'number' : 'table' }, inside, from, true);
  return q.ok && where ? { ...q, sql: `WITH ${quoteIdent(ASKED)} AS (SELECT * FROM ${quoteIdent(view)} ${where}) ${q.sql}` } : q;
}

/** The view settings a shape can draw (see the tile menu and tile Tools). */
export const DRAW_OPTIONS: Record<ChartShape['type'], ('scale' | 'topN' | 'sort' | 'labels' | 'dots' | 'relative')[]> = {
  'line-over-time': ['scale'],
  'bar-by-category': ['scale', 'topN', 'sort', 'labels', 'dots', 'relative'],
  'ranked-bars': ['scale', 'topN', 'labels', 'dots', 'relative'],
  'dot-plot': ['scale', 'topN', 'labels', 'dots', 'relative'],
  histogram: ['scale'],
};
