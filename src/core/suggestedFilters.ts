// Which columns the dashboard suggests filtering by, when nobody chose them. Each column that can be filtered by gets
// points for what it is (the profile), for the charts and headline numbers that read it now, and for being asked about
// lately. The same dashboard always gives the same list, with or without a model. Pure: no DOM, no I/O.
import { columnOf } from './chartEdit';
import type { Channel, ChartSpec } from './chartSpec';
import { filterColumn, type Filter } from './filter';
import { controlsFor, MAX_CHIPS, MAX_CONTROLS, usable, type FilterControl } from './filterControls';
import type { DefinitionSlice, DerivedColumn, Grouping, Measure } from './pack';
import type { FieldInfo } from './semantic';
import type { Brief, ColumnProfile, SavedGrouping } from './types';

/** How many are suggested. More are shown only when more are in use. */
export const SUGGESTED = 5;
/** Questions that count, the latest first. */
export const RECENT = 5;

/** What the dashboard shows and what was asked, as far as it says which columns matter. */
export interface SuggestionContext {
  brief: Brief;
  fields: Record<string, FieldInfo>;
  /** The file's columns, in its order: only these can be suggested. */
  columns: readonly ColumnProfile[];
  rows: number;
  derived?: readonly DerivedColumn[];
  measures?: readonly Measure[];
  /** The charts on the dashboard, in order. */
  charts?: readonly ChartSpec[];
  /** The headline numbers. */
  kpis?: readonly { sql: string; uses: readonly string[] }[];
  /** SQL behind charts someone wrote or pinned. */
  queries?: readonly string[];
  /** Recent questions, the latest first, with what their answers used: Brief fields or columns. */
  asked?: readonly { text: string; uses?: readonly string[] }[];
  /** The dashboard's filters. A column with one is always in the list. */
  filters?: readonly Filter[];
  /** The Brief's definitions that say which rows are of a kind, as Filters. */
  definitions?: readonly DefinitionSlice[];
  /** The Domain pack's groupings. The ones a person saved are in the Brief. */
  groupings?: readonly Grouping[];
  /** A model's groupings, checked, that nobody has saved. */
  proposed?: readonly SavedGrouping[];
  /** The Domain pack's pattern for number columns that aren't amounts. */
  notAmounts?: string;
  /** What a connected model would offer, best first. It adds to a column's points and may name its control. */
  model?: readonly FilterControl[];
}

const POINTS = {
  /** Kinds of data, by how much a reader gets from narrowing by them. */
  time: 30, few: 26, some: 22, flag: 18, number: 14, many: 8,
  role: 10,
  /** On a chart: its axis or color, a filter of the chart's own, or inside its number. Each further chart adds a little. */
  axis: 18, own: 12, inside: 8, again: 4, chartsMost: 32,
  kpi: 5,
  /** In the latest question. Each one before it counts for two thirds of the next. */
  asked: 30, fade: 2 / 3,
  model: 12,
  /** A second span of time or a second range says less than another kind of column. */
  repeat: -18,
  /** Fewer than this isn't worth the room. */
  least: 12,
} as const;

const IDENTIFIER = /(^|[_\s-])(id|uuid|guid|key|code|number|no|email|phone|url|zip|postcode)$|[a-z]I[dD]$/;

/** Names one thing, not a group: an id, whatever its type. Whole numbers that never repeat are ids too, when they are named like one. */
function identifies(f: FieldInfo, c: ColumnProfile, rows: number): boolean {
  if (f.type === 'id') return true;
  if (f.type === 'time' || f.type === 'flag') return false;
  const unique = rows > 20 && c.distinct >= rows * 0.95;
  return IDENTIFIER.test(c.name) && (unique || (f.type === 'category' && c.distinct > 60) || /(^|[_\s-])id$/i.test(c.name));
}

/** What a column is worth before looking at the dashboard. Null: only suggested when something points to it. */
function fromSchema(f: FieldInfo, c: ColumnProfile, rows: number): number | null {
  if (identifies(f, c, rows)) return null;
  const n = f.distinct ?? c.distinct;
  // Text to search says nothing at a glance, and nor does a list where most values are there once.
  if (controlsFor(f)[0] === 'search' || (f.type === 'category' && n > MAX_CHIPS && rows > 20 && n >= rows / 2)) return null;
  const kind = f.type === 'time' ? POINTS.time : f.type === 'flag' ? POINTS.flag : f.type === 'number' ? POINTS.number : n <= MAX_CHIPS ? POINTS.few : n <= 60 ? POINTS.some : POINTS.many;
  // Mostly empty: a filter on it would leave out nearly everything.
  return kind * (c.nullPct > 50 ? 0.4 : 1);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A name or a sentence as plain words: "customerSegment" and "customer_segment" are both "customer segment". */
export const plain = (s: string) => s.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Whether words are in a sentence, whole, in the singular or plural. */
export const says = (sentence: string, words: string) => !!words && new RegExp(`(^| )${escape(words).replace(/y$/, '(?:y|ies)')}(?:s|es)?( |$)`, 'u').test(sentence);

/** The columns a sentence names: by their name, by the Brief's word for them, or by a last word no other column has. */
export function columnsNamed(text: string, columns: readonly string[], brief: Brief, measures: readonly Measure[] = []): string[] {
  let sentence = plain(text);
  const names = columns.map((c) => ({ c, name: plain(c), label: plain(Object.values(brief.fields).find((f) => f.kind === 'role' && f.value === c)?.label ?? '') }));
  const named = new Set(names.filter((x) => says(sentence, x.name) || says(sentence, x.label)).map((x) => x.c));
  // "Conversion rate" is a number the dashboard works out, not the column "tax_rate".
  for (const m of measures) sentence = sentence.replace(new RegExp(`(^| )${escape(plain(m.label))}(?= |$)`, 'gu'), ' ');
  const last = (x: string) => x.split(' ').at(-1)!;
  for (const x of names) {
    const word = last(x.name);
    if (word.length >= 4 && names.filter((o) => last(o.name) === word).length === 1 && says(sentence, word)) named.add(x.c);
  }
  return columns.filter((c) => named.has(c));
}

/** The file's columns behind the names a chart, a measure or an answer uses. */
function reader({ brief, columns, derived = [] }: SuggestionContext) {
  const own = new Set(columns.map((c) => c.name));
  /** A Brief field's column. A setting can point to a role ("group by the start date"). */
  const field = (id: string): string[] => {
    const f = brief.fields[id], v = f?.value;
    if (!v) return own.has(id) ? [id] : [];
    if (f.kind === 'role') return own.has(v) ? [v] : [];
    const to = brief.fields[v];
    return to?.kind === 'role' && to.value && own.has(to.value) ? [to.value] : [];
  };
  /** A column the pack adds, such as a month, stands for the ones it is made from. */
  const column = (name: string): string[] => (own.has(name) ? [name] : derived.find((d) => d.name === name)?.from.flatMap(field) ?? []);
  const sql = (text: string): string[] => {
    const quoted = [...text.matchAll(/"((?:[^"]|"")+)"/g)].flatMap((m) => column(m[1].replace(/""/g, '"')));
    const added = derived.filter((d) => new RegExp(`\\b${escape(d.name)}\\b`).test(text)).flatMap((d) => column(d.name));
    // Written by hand, a name may have no quotes. One with an underscore is no SQL word.
    const bare = [...own].filter((c) => c.includes('_') && new RegExp(`\\b${escape(c)}\\b`, 'i').test(text));
    return [...new Set([...quoted, ...added, ...bare])];
  };
  return { field, column, sql };
}

export interface Scored { column: string; points: number }

/** Every column worth suggesting, the most useful first. On a tie, the file's order. */
export function rankFilters(ctx: SuggestionContext): Scored[] {
  const { brief, fields, columns, measures = [] } = ctx;
  const read = reader(ctx);
  const names = columns.map((c) => c.name);
  /** Adds the same points to each column once. */
  const tally = () => {
    const sum = new Map<string, number>();
    return { sum, add: (list: readonly string[], p: number) => { for (const c of new Set(list)) sum.set(c, (sum.get(c) ?? 0) + p); } };
  };

  const charts = tally(), seen = new Set<string>();
  const onChart = (list: readonly string[], p: number) => { for (const c of new Set(list)) { charts.add([c], seen.has(c) ? POINTS.again : p); seen.add(c); } };
  for (const spec of ctx.charts ?? []) {
    const axes: string[] = [], inside: string[] = [];
    for (const ch of [spec.x, spec.y, spec.color] as (Channel | undefined)[]) {
      if (!ch) continue;
      if ('measure' in ch) {
        const m = measures.find((x) => x.id === ch.measure);
        if (m) inside.push(...read.sql(m.sql), ...(m.uses ?? []).flatMap(read.field));
      } else (ch.aggregate ? inside : axes).push(...read.column(columnOf(ch, brief) ?? ''));
    }
    const own = (spec.filter ?? []).flatMap((f) => { try { return read.column(filterColumn(f, brief)); } catch { return []; } });
    onChart(axes, POINTS.axis);
    onChart(own.filter((c) => !axes.includes(c)), POINTS.own);
    onChart(inside.filter((c) => !axes.includes(c) && !own.includes(c)), POINTS.inside);
  }
  for (const q of ctx.queries ?? []) onChart(read.sql(q), POINTS.inside);

  const kpis = tally();
  kpis.add((ctx.kpis ?? []).flatMap((k) => [...read.sql(k.sql), ...k.uses.flatMap(read.field)]), POINTS.kpi);

  const asked = tally(), byName = new Set<string>();
  (ctx.asked ?? []).slice(0, RECENT).forEach((q, i) => {
    const p = POINTS.asked * POINTS.fade ** i;
    const named = columnsNamed(q.text, names, brief, measures);
    asked.add(named, p);
    for (const c of named) byName.add(c);
    // What its answer read, though nobody named it, counts for less.
    asked.add((q.uses ?? []).flatMap((u) => [...read.field(u), ...read.column(u)]).filter((c) => !named.includes(c)), p / 3);
  });

  const roles = new Set(brief.order.flatMap((id) => (brief.fields[id].kind === 'role' ? read.field(id) : [])));
  return columns.flatMap((c, at): (Scored & { at: number })[] => {
    const f = fields[c.name];
    if (!controlsFor(f).length) return [];
    const base = fromSchema(f, c, ctx.rows);
    const pointed = (asked.sum.get(c.name) ?? 0) + Math.min(POINTS.chartsMost, charts.sum.get(c.name) ?? 0);
    // An id or free text is suggested only when it was asked about: every table and count reads one.
    if (base === null) return byName.has(c.name) ? [{ column: c.name, points: asked.sum.get(c.name)!, at }] : [];
    const place = ctx.model?.findIndex((m) => m.column === c.name) ?? -1;
    const points = base + pointed + (roles.has(c.name) ? POINTS.role : 0) + (kpis.sum.get(c.name) ?? 0) + (place >= 0 ? Math.max(4, POINTS.model - 2 * place) : 0);
    return [{ column: c.name, points, at }];
  }).sort((a, b) => b.points - a.points || a.at - b.at).map(({ column, points }) => ({ column, points }));
}

/** The columns with a filter on the dashboard, as far as they can be filtered by a control. */
function inUse(filters: readonly Filter[], brief: Brief, fields: Record<string, FieldInfo>): string[] {
  const names = filters.flatMap((f) => { try { return [filterColumn(f, brief)]; } catch { return []; } });
  return [...new Set(names)].filter((c) => controlsFor(fields[c]).length);
}

/**
 * The filters to suggest: the best of `rankFilters`, less points for a second span of time or a second range, so the
 * list isn't all of one kind. A column with a filter is always among them, in its own place: using one moves nothing.
 */
export function suggestedFilters(ctx: SuggestionContext): FilterControl[] {
  const { brief, fields, filters = [], model = [] } = ctx;
  const active = inUse(filters, brief, fields).slice(0, MAX_CONTROLS);
  const as = (column: string) => model.find((m) => m.column === column)?.as;
  const left = rankFilters(ctx), picked: Scored[] = [];
  const kindOf = (c: string) => controlsFor(fields[c])[0];
  while (left.length && picked.length < SUGGESTED) {
    const worth = left.map((s) => {
      const kind = kindOf(s.column);
      const same = kind === 'dates' || kind === 'range' ? picked.filter((p) => kindOf(p.column) === kind).length : 0;
      return { ...s, points: s.points + same * POINTS.repeat };
    });
    const best = worth.reduce((a, b) => (b.points > a.points ? b : a));
    if (best.points < POINTS.least) break;
    picked.push(best);
    left.splice(left.findIndex((s) => s.column === best.column), 1);
  }
  // One in use that isn't among the best takes the place of the last that isn't in use.
  const list = picked.map((p) => p.column);
  for (const c of active) {
    if (list.includes(c)) continue;
    if (list.length >= SUGGESTED) {
      const out = list.findLastIndex((x) => !active.includes(x));
      if (out >= 0) list.splice(out, 1);
    }
    list.push(c);
  }
  return usable(list.map((column) => ({ column, as: as(column) })), fields);
}

/** The filters to show: the ones a person chose, in their order, whatever the dashboard shows. Else the suggested ones. */
export function shownFilters(chosen: { rail?: readonly string[]; controls?: readonly FilterControl[] }, ctx: SuggestionContext): FilterControl[] {
  if (chosen.rail) return usable(chosen.rail.map((column) => ({ column, as: chosen.controls?.find((c) => c.column === column)?.as })), ctx.fields);
  return suggestedFilters(ctx);
}

/**
 * The list while someone is using it: as it was, so nothing moves under the pointer. One in use that isn't in it is added
 * at the end. The new list shows once they leave it.
 */
export function heldFilters(was: readonly FilterControl[], now: readonly FilterControl[], ctx: Pick<SuggestionContext, 'brief' | 'fields' | 'filters'>): FilterControl[] {
  const more = inUse(ctx.filters ?? [], ctx.brief, ctx.fields).filter((c) => !was.some((w) => w.column === c));
  return usable([...was, ...more.map((column) => now.find((n) => n.column === column) ?? { column })], ctx.fields).slice(0, Math.max(was.length, MAX_CONTROLS));
}
