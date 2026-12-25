// Suggested filters: named slices of the data, each made of two or more Filters on different columns. They are read off the
// spec: the named groups and the definitions of the Domain pack and the Brief (core/groupings.ts), put together with the
// latest period, a high amount, or a value someone asked about, and ordered by what the dashboard shows. A connected model
// fills the gaps, with presets and groupings that are checked here. This file knows no field and no place: with no spec and
// no model, it falls back on the shape of the data alone, the same for any data. What a person confirmed or removed
// (Layout.presets) comes before all of it. Pure: no DOM, no I/O.
import { optionLabel } from './brief';
import { checkFilter, filterColumn, filterCondition, filterEnd, type Filter, type FilterContext } from './filter';
import { groupingsFor } from './groupings';
import { controlsFor, spanOf, spansOf, toggleValues } from './filterControls';
import { plain, rankFilters, RECENT, says, type SuggestionContext } from './suggestedFilters';
import type { FieldInfo } from './semantic';
import type { Brief } from './types';

/** @guide filters 24 Suggested filters
 * In **Explore**, **Suggested filters** starts with slices of your data that are ready to click. Each one sets two filters or more at once: a region in the latest year, late payments with a high amount. The line under its name says what it filters by.
 *
 * Click one to use it and click it again to take off just what it set. Clicking another one swaps them. Filters you set yourself on other columns stay. One **Undo** takes a click back. If you change one of its filters by hand, it no longer shows as in use.
 *
 * They come from your [Brief](brief) and the data pack: the groups they name, such as which places make a region, and your definitions once you confirm them. A connected [model](models) fills the gaps, and what it proposes is checked against the data. With neither, you get plain slices of any data: the most common values, the highest quarter of a number, the latest year. None has values your data lacks or keeps no rows, and what you asked lately counts too.
 *
 * **Review suggestions**, under them, is where you settle what readers get: confirm one, rename it, change its filters, remove it or add your own. Once one is confirmed, only confirmed ones are shown. What you decide is saved with the dashboard and goes along in a [link](share).
 *
 * **Groups** in the same place lists the groups in use and where each comes from. One a model proposes can be saved to the Brief, and then it is part of what your data means: suggestions are made from it with or without a model.
 */

/** How many are offered. */
export const PRESETS = 5;
/** Most combinations whose rows are counted. */
export const MOST_COUNTED = 40;
/** Values looked at in one column, the most common first. */
export const VALUES_SEEN = 60;

/** One column's part of a preset, as `filter.set` takes it. */
export interface PresetFilter { column: string; keep?: string[]; min?: string; max?: string; label?: string }
export interface FilterPreset {
  id: string;
  /** In plain words: "North 2025". */
  name: string;
  filters: PresetFilter[];
  /** What it filters by, short, for a quiet line: "Store: Oslo, Bergen +3 · Ordered: 2025". */
  preview: string;
  /** The same with every value. */
  detail: string;
}

/** What someone settled: the presets to offer, and the suggestions they don't want back. */
export interface SavedPreset { name: string; filters: PresetFilter[] }
export interface SavedPresets { kept: SavedPreset[]; removed: { id: string; name: string }[] }
export const MAX_KEPT = 12, MAX_NAME = 60;

/** What a preset is, whatever its name and the order of its filters and values. */
export const presetId = (filters: readonly PresetFilter[]) => filters.map(partId).sort().join(' & ');
const partId = (f: PresetFilter) => `${f.column}:${f.keep ? [...f.keep].sort().join('|') : `${f.min ?? ''}..${f.max ?? ''}`}`;

/** What a look at the rows says about a column: its values, the most common first, or where its quarters are. */
export interface ColumnFacts { values?: readonly { v: string; n: number }[]; low?: number; high?: number; min?: number; max?: number }
export type Facts = Record<string, ColumnFacts>;

/** A column's name as people would say it: the Brief's word for it, or the column's own. */
export function columnLabel(brief: Brief, column: string): string {
  const role = Object.values(brief.fields).find((f) => f.kind === 'role' && f.value === column);
  // "Main measure" says nothing about the data: the column's own name does.
  const words = (role?.anyColumn ? undefined : role?.label) ?? column.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ---------- Slices of one column ----------

type Part = 'group' | 'watch' | 'amount' | 'time';
const ORDER: Part[] = ['group', 'watch', 'amount', 'time'];
/** What a slice says, before the dashboard is looked at. */
const WORTH = { year: 26, recent: 24, high: 24, top: 20, quarter: 14, value: 12, before: 10,
  /** What the spec defines: a confirmed definition above all, then the groups it names, then what is only assumed or proposed. */
  confirmed: 50, named: 34, assumed: 24, proposed: 22 } as const;
/**
 * How much of a column's own rank counts, what a value named in a question adds, what each further use of a slice, a column or
 * a kind of combination takes away, what rows to look into with a high amount add (that is where the money is), a named group
 * in one year (the slice people ask for by name), and what each group after a grouping's first gives up.
 */
const RANKED = 0.5, SAID = 24, AGAIN = 16, SAME_COLUMN = 14, SAME_IDEA = 12, RISK = 14, NAMED_YEAR = 10, LATER = 5;

interface Slice {
  part: Part; name: string; filter: PresetFilter; short: string; full: string; points: number;
  /** The spec names it: a group or a definition. */
  spec?: true;
  /** A question names it. */
  asked?: true;
  /** Columns a definition is worked out from: a second filter on one says the same twice. */
  reads?: readonly string[];
}
type Found = Omit<Slice, 'points'> & { worth: number };

const plural = (w: string) => (/(s|x|z|ch|sh)$/i.test(w) ? (/[^su]s$/i.test(w) ? w : `${w}es`) : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
/** A name inside a sentence: "Unit price" is "unit price", "ARR" stays. */
const inside = (s: string) => (/^[A-Z][a-z]/.test(s) || /^[A-Z] /.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
/** A few values, and how many more: long ones would leave no room for the next filter. */
const few = (list: readonly string[]) => {
  const n = list.length <= 4 && list.join(', ').length <= 24 ? list.length : list.slice(0, 3).join(', ').length <= 24 ? Math.min(3, list.length) : 1;
  return n === list.length ? list.join(', ') : `${list.slice(0, n).join(', ')} +${list.length - n}`;
};

/** The number a quarter of the rows are at or past, with few digits, never past the last value. */
const rounded = (v: number) => (Number.isInteger(v) ? v : Number(v.toPrecision(3)));

/** What the shape of a column offers, whatever it is about: its latest spans, its top quarter, its most common values. */
function slicesOf(f: FieldInfo, column: string, label: string, facts: ColumnFacts, ctx: SuggestionContext): Found[] {
  const out: Found[] = [];
  const add = (part: Part, worth: number, name: string, filter: Omit<PresetFilter, 'column'>, short: string, full = short) => out.push({ part, worth, name, filter: { column, ...filter }, short: `${label}: ${short}`, full: `${label}: ${full}` });
  const keep = (worth: number, name: string, values: string[], as?: string) => add('group', worth, name, { keep: values, ...(as && values.length > 1 ? { label: as } : {}) }, few(values), values.join(', '));

  if (f.type === 'time') {
    const c = ctx.columns.find((x) => x.name === column);
    for (const s of spansOf(c, f.grain)) {
      const worth = { '1m': 0, '3m': WORTH.quarter, '12m': WORTH.recent, year: WORTH.year, before: WORTH.before }[s.id] ?? 0;
      if (worth) add('time', worth, s.label, { min: s.min, ...(s.max ? { max: s.max } : {}) }, s.label, `${s.min} to ${s.max ?? String(c?.max ?? '').slice(0, 10)}`);
    }
    return out;
  }
  if (f.type === 'number') {
    const { low, high, min, max } = facts;
    if (f.grain === 'year') {
      if (max !== undefined && min !== undefined && max > min) add('time', WORTH.year, String(max), { min: String(max), max: String(max) }, String(max));
      return out;
    }
    if ((ctx.notAmounts && new RegExp(ctx.notAmounts, 'i').test(column)) || (f.distinct ?? 0) <= 8 || low === undefined || high === undefined || min === undefined || max === undefined || !(low < high)) return out;
    const top = rounded(high);
    if (top > min && top <= max) add('amount', WORTH.high, `High ${inside(label)}`, { min: String(top) }, `${filterEnd(top)} or more`);
    return out;
  }
  // A blank says nothing in a name.
  const values = (facts.values ?? []).map((x) => x.v).filter((v) => v.trim());
  if (values.length < 2) return out;
  if (f.type === 'flag') {
    const [yes, no] = toggleValues(values);
    if (yes.label === 'Yes' && no?.label === 'No') { keep(WORTH.value, `${label}: yes`, [yes.value]); return out; }
  }
  const called = (v: string) => (v.length <= 2 || /^[\d.,\s-]+$/.test(v) ? `${label} ${v}` : v);
  // The most common values: of a long list a few together, of a short one the first.
  if (values.length > 8) keep(WORTH.top, `Top ${plural(inside(label))}`, values.slice(0, values.length >= 15 ? 5 : 3), `Top ${plural(inside(label))}`);
  else keep(WORTH.value, called(values[0]), [values[0]]);
  // One a question names. "A" is in every sentence.
  const asked = values.find((v) => v.trim().length >= 3 && (ctx.asked ?? []).slice(0, RECENT).some((q) => says(plain(q.text), plain(v))));
  if (asked) {
    const had = out.find((s) => s.filter.keep?.length === 1 && s.filter.keep[0] === asked);
    if (had) had.asked = true; else { keep(WORTH.value, called(asked), [asked]); out.at(-1)!.asked = true; }
  }
  return out;
}

/** The columns worth a look for presets, whatever the dashboard shows: the ones whose values are read once. */
export function presetColumns(ctx: SuggestionContext, most = 12): { listed: string[]; numbers: string[] } {
  const all = rankFilters({ ...ctx, charts: [], kpis: [], queries: [], asked: [], model: undefined }).map((s) => s.column);
  const type = (c: string) => ctx.fields[c].type;
  return { listed: all.filter((c) => type(c) === 'category' || type(c) === 'flag').slice(0, most), numbers: all.filter((c) => type(c) === 'number').slice(0, most) };
}

/** Three slices of numbers side by side say less than a place, a time and an amount. */
const MOST: Partial<Record<FieldInfo['type'], number>> = { time: 1, number: 3, category: 5, flag: 2 };

export interface ScoredPreset extends FilterPreset { points: number; slices: string[]; /** The kinds of its slices: a group and a time, say. */ idea: string; /** Made from the shape of the data alone, for want of a spec and a model. */ fallback?: true }

/** The Brief's definitions in force, each with the option chosen. An open one isn't settled, so it says nothing yet. */
export function defined(ctx: Pick<SuggestionContext, 'brief' | 'fields' | 'definitions'>) {
  return (ctx.definitions ?? []).flatMap((d) => {
    const f = ctx.brief.fields[d.field];
    return f?.value && f.status !== 'open' && ctx.fields[d.filter.column] ? [{ ...d, means: optionLabel(f), confirmed: f.status === 'confirmed' }] : [];
  });
}

/** The groupings in force for this data: the spec's, and a model's that nobody has saved yet. */
export const groupingsIn = (ctx: SuggestionContext, facts: Facts) => groupingsFor(ctx, facts, VALUES_SEEN);

/** The slices the spec names: its groups, less the values a confirmed definition settles, and its definitions. */
function specSlices(ctx: SuggestionContext, facts: Facts, rank: (columns: readonly string[]) => number, said: (...names: string[]) => number): Slice[] {
  const settled = defined(ctx).filter((d) => d.confirmed).map((d) => ({ reads: d.reads, takes: new RegExp(d.takes, 'i') }));
  const groups = groupingsIn(ctx, facts).flatMap(({ column, from, groups: list }) => list.flatMap((g, i): Slice[] => {
    const keep = g.keep.filter((v) => !settled.some((d) => d.reads.includes(column) && d.takes.test(v)));
    if (!keep.length) return [];
    const label = columnLabel(ctx.brief, column);
    return [{
      part: g.watch ? 'watch' : 'group', name: g.rows, filter: { column, keep, ...(keep.length > 1 ? { label: g.name } : {}) }, spec: true,
      short: `${label}: ${few(keep)}`, full: `${label}: ${keep.join(', ')}`,
      points: Math.max(WORTH.value, (from === 'model' ? WORTH.proposed : WORTH.named) - LATER * i) + RANKED * rank([column]) + said(g.name, g.rows),
    }];
  }));
  const definitions = defined(ctx).map((d): Slice => {
    const words = `${d.filter.label ?? d.name}: ${d.means}`;
    return { part: 'watch', name: d.name, filter: d.filter, spec: true, short: words, full: words, reads: d.reads, points: (d.confirmed ? WORTH.confirmed : WORTH.assumed) + RANKED * rank(d.reads) + said(d.filter.label ?? d.name, d.name) };
  });
  return [...groups, ...definitions];
}

/**
 * Every combination worth offering, the best first. With groups or definitions in the spec, each has one of them in it, with
 * a time, a high amount, or a value a question names. Without any, what is left is the shape of the data: the most common
 * values, the top quarter of a number and the latest period, two at a time. Those are marked `fallback`.
 */
export function presetCandidates(ctx: SuggestionContext, facts: Facts): ScoredPreset[] {
  const used: Partial<Record<FieldInfo['type'], number>> = {};
  const asked = (ctx.asked ?? []).slice(0, RECENT).map((q) => plain(q.text)), ranks = rankFilters(ctx);
  const said = (...names: string[]) => { const at = asked.findIndex((q) => names.some((n) => says(q, plain(n)))); return at >= 0 ? SAID * (2 / 3) ** at : 0; };
  const spec = specSlices(ctx, facts, (columns) => Math.max(0, ...ranks.filter((x) => columns.includes(x.column)).map((x) => x.points)), said);
  const shapes = ranks.flatMap(({ column, points }): Slice[] => {
    const f = ctx.fields[column], n = used[f.type] ?? 0;
    if (n >= (MOST[f.type] ?? 0)) return [];
    const found = slicesOf(f, column, columnLabel(ctx.brief, column), facts[column] ?? {}, ctx);
    if (found.length) used[f.type] = n + 1;
    return found.map(({ worth, ...s }) => ({ ...s, points: worth + RANKED * points + (s.asked ? said(s.filter.keep![0]) : said(s.name)) }));
  });
  const slices = spec.length ? [...spec, ...shapes.filter((s) => s.part !== 'group' || s.asked)] : shapes;
  const out: ScoredPreset[] = [];
  for (const [i, one] of slices.entries()) for (const two of slices.slice(i + 1)) {
    if (one.filter.column === two.filter.column || (spec.length > 0 && !one.spec && !two.spec) || (one.part === two.part && (one.part !== 'group' || !spec.length))) continue;
    if (one.reads?.includes(two.filter.column) && two.part !== 'time' || two.reads?.includes(one.filter.column) && one.part !== 'time') continue;
    const [a, b] = ORDER.indexOf(one.part) <= ORDER.indexOf(two.part) ? [one, two] : [two, one];
    const year = b.part === 'time' && /^\d{4}$/.test(b.name);
    out.push({
      id: presetId([a.filter, b.filter]), slices: [partId(a.filter), partId(b.filter)], idea: `${a.part} ${b.part}`, ...(spec.length ? {} : { fallback: true as const }),
      name: year ? `${a.name} ${b.name}` : `${a.name}, ${inside(b.name)}`,
      filters: [a.filter, b.filter], preview: `${a.short} · ${b.short}`, detail: `${a.full}\n${b.full}`,
      // Two groups are a finer cut, not a question.
      points: a.points + b.points - (a.part === b.part ? 14 : 0) + (a.part === 'watch' && b.part === 'amount' ? RISK : 0) + (a.spec && a.part === 'group' && year ? NAMED_YEAR : 0),
    });
  }
  return out.sort((x, y) => y.points - x.points);
}

/** A preset's part as the Filter it becomes. */
const asFilter = ({ column, ...f }: PresetFilter): Filter => ({ field: column, ...f });
/** The rows a preset keeps, as a condition: to count them. */
export const presetCondition = (p: Pick<FilterPreset, 'filters'>, ctx: FilterContext) => p.filters.map((f) => `(${filterCondition(asFilter(f), ctx)})`).join(' AND ');

/** Enough rows to say something, and fewer than nearly all of them. */
const worthwhile = (n: number | undefined, rows: number) => n !== undefined && n >= (rows >= 1000 ? 10 : 1) && n <= rows * 0.95;

/**
 * The presets to offer: the best of the candidates whose rows are known, each taking points from the others that are made of
 * the same slices or columns, so that the list isn't one idea five times. `proposed` are a model's, already checked.
 */
export function pickPresets(candidates: readonly ScoredPreset[], counts: ReadonlyMap<string, number>, rows: number, proposed: readonly ScoredPreset[] = [], removed: SavedPresets['removed'] = []): ScoredPreset[] {
  const fine = (p: ScoredPreset) => worthwhile(counts.get(p.id), rows) && !isRemoved(p, removed);
  // A model's come first, in its order; the spec's fill what is left. The fallback is only for when there is neither.
  const picked = proposed.filter(fine).slice(0, PRESETS), any = picked.length > 0;
  const left = candidates.filter((p) => fine(p) && !(any && p.fallback) && !picked.some((q) => q.id === p.id));
  const uses = (p: ScoredPreset) => picked.reduce((sum, q) => sum + (q.idea === p.idea ? SAME_IDEA : 0) + AGAIN * p.slices.filter((s) => q.slices.includes(s)).length + SAME_COLUMN * p.filters.filter((f) => q.filters.some((g) => g.column === f.column)).length, 0);
  while (left.length && picked.length < PRESETS) {
    const best = left.map((p) => ({ p, points: p.points - uses(p) })).reduce((a, b) => (b.points > a.points ? b : a)).p;
    if (!picked.some((p) => p.name === best.name || p.id === best.id)) picked.push(best);
    left.splice(left.indexOf(best), 1);
  }
  return picked;
}

/** The list with a preset that is on but no longer among the best, at the end. One is enough: filters set by hand can add up to several. */
export function withActive(list: readonly ScoredPreset[], all: readonly ScoredPreset[], on: (p: ScoredPreset) => boolean): ScoredPreset[] {
  const more = list.some(on) ? undefined : all.find(on);
  return more ? [...list, more] : [...list];
}

// ---------- On and off ----------

const same = (a: Filter, b: PresetFilter) => {
  const end = (v: unknown) => (v === undefined ? '' : String(v));
  const values = (list: readonly unknown[] = []) => JSON.stringify([...new Set(list.map(String))].sort());
  return !a.drop?.length && !a.contains && !a.missing && values(a.keep) === values(b.keep) && end(a.min) === end(b.min) && end(a.max) === end(b.max);
};
const columnIn = (f: Filter, brief: Brief) => { try { return filterColumn(f, brief); } catch { return null; } };

/** Whether every filter of a preset is on the dashboard just as it sets them. It is read off the filters, so it holds after Undo, a reload or a click elsewhere. */
export const presetOn = (p: Pick<FilterPreset, 'filters'>, filters: readonly Filter[], brief: Brief) =>
  p.filters.every((want) => filters.some((f) => columnIn(f, brief) === want.column && same(f, want)));

/**
 * What a click on a preset does: takes its own filters off when it is on; else sets them, after taking off those of any other
 * preset that is on. Filters on other columns are left alone.
 */
export function presetClick(p: FilterPreset, all: readonly FilterPreset[], filters: readonly Filter[], brief: Brief): { clear: string[]; set: PresetFilter[] } {
  if (presetOn(p, filters, brief)) return { clear: p.filters.map((f) => f.column), set: [] };
  const others = all.filter((o) => o.id !== p.id && presetOn(o, filters, brief)).flatMap((o) => o.filters.map((f) => f.column));
  return { clear: [...new Set(others)].filter((c) => !p.filters.some((f) => f.column === c)), set: p.filters };
}

// ---------- What a person or a model wrote ----------

/** A numbers' name moves a little when the data does ("16.8 or more"), so a removed preset is known by its name too. */
export const isRemoved = (p: Pick<FilterPreset, 'id' | 'name'>, removed: SavedPresets['removed']) => removed.some((r) => r.id === p.id || r.name === p.name);

/** A preset from its filters alone, with the words the generated ones use. */
export function presetOf({ name, filters }: SavedPreset, ctx: Pick<SuggestionContext, 'brief' | 'fields' | 'definitions' | 'columns'>): FilterPreset {
  const words = filters.map((f) => {
    const label = columnLabel(ctx.brief, f.column), info = ctx.fields[f.column];
    const d = defined(ctx).find((x) => partId(x.filter) === partId(f));
    if (d) { const w = `${d.filter.label ?? d.name}: ${d.means}`; return [w, w]; }
    if (f.keep) return [`${label}: ${few(f.keep)}`, `${label}: ${f.keep.join(', ')}`];
    const as = info?.grain === 'year' && info.type === 'number' ? 'year' as const : 'grouped' as const, end = (v?: string) => filterEnd(v, as);
    const range = f.min !== undefined && f.max !== undefined ? (f.min === f.max ? end(f.min) : `${end(f.min)} to ${end(f.max)}`) : f.min !== undefined ? `${end(f.min)} or ${info?.type === 'time' ? 'later' : 'more'}` : `${end(f.max)} or ${info?.type === 'time' ? 'earlier' : 'less'}`;
    const span = info?.type === 'time' ? spanOf(asFilter(f), spansOf(ctx.columns.find((c) => c.name === f.column), info.grain))?.label : undefined;
    return [`${label}: ${span ?? range}`, `${label}: ${range}`];
  });
  return { id: presetId(filters), name, filters, preview: words.map((w) => w[0]).join(' · '), detail: words.map((w) => w[1]).join('\n') };
}

/** Whether every filter still has its column in this data. */
export const presetFits = (p: Pick<SavedPreset, 'filters'>, ctx: FilterContext) => p.filters.every((f) => { try { checkFilter(asFilter(f), ctx); return ctx.fields[f.column] !== undefined; } catch { return false; } });

/** What readers are offered: the confirmed presets once there are any, else the generated ones. */
export const offeredPresets = (saved: SavedPresets | undefined, generated: readonly FilterPreset[], ctx: Pick<SuggestionContext, 'brief' | 'fields' | 'definitions' | 'columns'>): FilterPreset[] =>
  saved?.kept.length ? saved.kept.filter((p) => presetFits(p, ctx)).map((p) => presetOf(p, ctx)) : generated.filter((p) => !isRemoved(p, saved?.removed ?? []));

/** The decisions a person can make, each as the whole record that is saved. `was`: the suggestion or preset it is about. */
export const review = {
  confirm: (saved: SavedPresets, p: SavedPreset): SavedPresets => (saved.kept.some((k) => presetId(k.filters) === presetId(p.filters)) ? saved : { ...saved, kept: [...saved.kept, { name: p.name, filters: p.filters }] }),
  /** Back to a suggestion. */
  unconfirm: (saved: SavedPresets, id: string): SavedPresets => ({ ...saved, kept: saved.kept.filter((k) => presetId(k.filters) !== id) }),
  /** A changed preset is a confirmed one, in its old place. The suggestion it came from doesn't come back beside it. */
  edit(saved: SavedPresets, was: { id: string; name: string } | null, next: SavedPreset): SavedPresets {
    const id = presetId(next.filters), at = was ? saved.kept.findIndex((k) => presetId(k.filters) === was.id) : -1;
    const rest = saved.kept.filter((k, i) => i !== at && presetId(k.filters) !== id);
    const place = at < 0 ? rest.length : Math.min(at, rest.length);
    const gone = was && was.id !== id && !saved.removed.some((r) => r.id === was.id) ? [{ id: was.id, name: was.name }] : [];
    return { kept: [...rest.slice(0, place), next, ...rest.slice(place)], removed: [...saved.removed.filter((r) => r.id !== id), ...gone] };
  },
  remove: (saved: SavedPresets, p: { id: string; name: string }): SavedPresets => ({ kept: saved.kept.filter((k) => presetId(k.filters) !== p.id), removed: isRemoved(p, saved.removed) ? saved.removed : [...saved.removed, { id: p.id, name: p.name }] }),
};

/** Spans and bands a model can name instead of writing dates and amounts, which it may not have been shown. */
export const NAMED_RANGES = ['latest year', 'year before', 'last 12 months', 'last 3 months', 'high', 'low'] as const;
/** What a model proposes: names and Filter parts, never SQL. */
export interface Proposal { name: string; filters: { column: string; /** A group the spec has, by name, instead of its values. */ group?: string | null; keep?: string[] | null; min?: string | null; max?: string | null; range?: (typeof NAMED_RANGES)[number] | null }[] }

/**
 * A model's proposals as presets, less those that don't hold up: a column or value the data doesn't have, a range outside
 * it, fewer than two filters, or a number in the name that isn't in its filters. How many rows each keeps is counted after.
 */
export function checkProposals(raw: unknown, ctx: SuggestionContext, facts: Facts): ScoredPreset[] {
  const out: ScoredPreset[] = [];
  for (const p of (Array.isArray(raw) ? raw : []) as Partial<Proposal>[]) {
    const name = typeof p?.name === 'string' ? p.name.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.length > MAX_NAME || !Array.isArray(p.filters)) continue;
    const filters = p.filters.map((f) => checkPart(f, ctx, facts));
    if (filters.length < 2 || filters.length > 4 || filters.some((f) => !f)) continue;
    const parts = filters as PresetFilter[];
    if (new Set(parts.map((f) => f.column)).size !== parts.length) continue;
    const preset = presetOf({ name, filters: parts }, ctx);
    const digits = (s: string) => s.match(/\d+(?:\.\d+)?/g) ?? [];
    const known = new Set(digits(`${preset.preview} ${preset.detail}`.replace(/(\d),(?=\d{3})/g, '$1')));
    if (digits(name.replace(/(\d),(?=\d{3})/g, '$1')).some((d) => !known.has(d))) continue;
    if (out.some((o) => o.id === preset.id || o.name === name) || !presetFits(preset, ctx)) continue;
    out.push({ ...preset, points: 0, slices: parts.map(partId), idea: 'model' });
  }
  return out;
}

function checkPart(f: Proposal['filters'][number] | null, ctx: SuggestionContext, facts: Facts): PresetFilter | null {
  if (!f || typeof f.column !== 'string') return null;
  const d = defined(ctx).find((x) => x.filter.column === f.column);
  // A definition is taken whole: what it means is the Brief's to say.
  if (d) return !f.keep?.length || (d.filter.keep && partId({ column: f.column, keep: f.keep.map(String) }) === partId(d.filter)) ? d.filter : null;
  const c = ctx.columns.find((x) => x.name === f.column), info = ctx.fields[f.column], known = facts[f.column];
  if (!c || !controlsFor(info).length) return null;
  if (info.type === 'time' || info.type === 'number') {
    if (f.keep?.length) return null;
    if (f.range) {
      if (info.type === 'time') {
        const span = spansOf(c, info.grain).find((s) => s.id === { 'latest year': 'year', 'year before': 'before', 'last 12 months': '12m', 'last 3 months': '3m' }[f.range as string]);
        return span ? { column: c.name, min: span.min, ...(span.max ? { max: span.max } : {}) } : null;
      }
      if (known?.low === undefined || known.high === undefined || !(known.low < known.high)) return null;
      return f.range === 'high' ? { column: c.name, min: String(rounded(known.high)) } : f.range === 'low' ? { column: c.name, max: String(rounded(known.low)) } : null;
    }
    const given = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v).trim());
    const min = given(f.min), max = given(f.max);
    if (min === undefined && max === undefined) return null;
    const time = info.type === 'time', at = (v: string) => (time ? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN) : Number(v));
    const [lo, hi] = time ? [at(String(c.min ?? '').slice(0, 10)), at(String(c.max ?? '').slice(0, 10))] : [known?.min ?? NaN, known?.max ?? NaN];
    if ([min, max].some((v) => v !== undefined && !Number.isFinite(at(v)))) return null;
    if ((min !== undefined && at(min) > hi) || (max !== undefined && at(max) < lo) || (min !== undefined && max !== undefined && at(min) > at(max))) return null;
    return { column: c.name, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  }
  if (typeof f.group === 'string' && f.group) {
    const name = plain(f.group), g = groupingsIn(ctx, facts).filter((x) => x.column === c.name).flatMap((x) => x.groups).find((x) => plain(x.name) === name || plain(x.rows) === name);
    return g ? { column: c.name, keep: g.keep, ...(g.keep.length > 1 ? { label: g.name } : {}) } : null;
  }
  if (!Array.isArray(f.keep) || !f.keep.length) return null;
  // Written another way, it is still the data's own value that is kept. One it doesn't have is left out: a group can have more in it than this data.
  const values = (known?.values ?? []).map((x) => x.v), by = new Map(values.map((v) => [v.trim().toLowerCase(), v]));
  const keep = [...new Set(f.keep.flatMap((v) => (values.includes(String(v)) ? [String(v)] : by.get(String(v).trim().toLowerCase()) ?? [])))];
  return keep.length && keep.length < Math.max(values.length, 2) ? { column: c.name, keep } : null;
}
