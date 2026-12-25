// Named groups of a column's values, such as regions of a list of places. They are part of the spec: a Domain pack brings
// some as data, and a person saves others in the Brief. This file only reads them; it knows no value and no field of its
// own. Which groups there are for the data that is open is worked out from the values it has. Pure: no DOM, no I/O.
import type { Grouping } from './pack';
import type { FieldInfo } from './semantic';
import type { Brief, SavedGrouping } from './types';

export const MAX_GROUPINGS = 20, MAX_GROUPS = 30;

/** A group as this data has it. */
export interface GroupFound { name: string; /** The rows in it, in words. */ rows: string; keep: string[]; /** Rows someone should look into. */ watch: boolean }
/** Where a grouping comes from: the Domain pack, a person who saved it, or a model whose proposal nobody has saved. */
export type GroupingSource = 'pack' | 'saved' | 'model';
export interface GroupingFound { column: string; name: string; from: GroupingSource; groups: GroupFound[] }

export interface GroupingContext {
  brief: Brief;
  fields: Record<string, FieldInfo>;
  /** The Domain pack's. */
  groupings?: readonly Grouping[];
  /** A model's, checked against the data. */
  proposed?: readonly SavedGrouping[];
}
type Seen = Record<string, { values?: readonly { v: string }[] } | undefined>;

const norm = (s: string) => s.trim().toLowerCase();
/** What tells two groupings apart: a column can be grouped in more than one way. */
export const groupingKey = (g: Pick<SavedGrouping, 'column' | 'name'>) => `${g.column}:${norm(g.name)}`;

function fromPack(g: Grouping, ctx: GroupingContext, seen: Seen): GroupingFound | null {
  const column = 'role' in g.on ? ctx.brief.fields[g.on.role]?.value : g.on.column;
  const values = column ? (seen[column]?.values ?? []).map((x) => x.v).filter((v) => v.trim()) : [];
  if (!column || !ctx.fields[column] || !values.length) return null;
  const rest = new Set((g.rest ?? []).map(norm));
  const groups = g.groups.map((x) => ({ x, names: new Set((x.values ?? []).map(norm)), like: x.match ? new RegExp(x.match, 'i') : null, keep: [] as string[] }));
  let known = 0;
  for (const v of values) {
    const at = groups.find((y) => y.names.has(norm(v)) || y.like?.test(v));
    if (at) at.keep.push(v);
    if (at || rest.has(norm(v))) known++;
  }
  // Written before the data was seen: when it doesn't know most of the values, they are something else that looks alike.
  if (known < values.length * (g.covers ?? 0)) return null;
  const found = groups.filter((y) => y.keep.length && y.keep.length < values.length).map(({ x, keep }) => ({ name: x.name, rows: x.rows ?? x.name, keep, watch: !!x.watch }));
  return found.length ? { column, name: g.name, from: 'pack', groups: found } : null;
}

/** One made for this data: its values are the data's own. One the data no longer has is left out, as far as all its values were read. */
function fromData(g: SavedGrouping, from: GroupingSource, ctx: GroupingContext, seen: Seen, all: number): GroupingFound | null {
  if (!ctx.fields[g.column]) return null;
  const values = (seen[g.column]?.values ?? []).map((x) => x.v), whole = values.length > 0 && values.length < all;
  const groups = g.groups.map((x) => ({ name: x.name, rows: x.name, keep: whole ? x.values.filter((v) => values.includes(v)) : x.values, watch: false })).filter((x) => x.keep.length && !(whole && x.keep.length >= values.length));
  return groups.length ? { column: g.column, name: g.name, from, groups } : null;
}

/**
 * The groupings in force. One a person saved takes the place of the pack's with the same name on the same column, and a
 * model's proposal gives way to both. `all`: how many values are read of a column at most.
 */
export function groupingsFor(ctx: GroupingContext, seen: Seen, all = Infinity): GroupingFound[] {
  const out: GroupingFound[] = [], taken = new Set<string>();
  const add = (g: GroupingFound | null) => { if (g && !taken.has(groupingKey(g))) { taken.add(groupingKey(g)); out.push(g); } };
  for (const g of ctx.brief.groupings ?? []) { add(fromData(g, 'saved', ctx, seen, all)); taken.add(groupingKey(g)); }
  for (const g of ctx.groupings ?? []) add(fromPack(g, ctx, seen));
  for (const g of ctx.proposed ?? []) add(fromData(g, 'model', ctx, seen, all));
  return out;
}

/** The Brief's groupings with one more, or changed. */
export const withGrouping = (saved: readonly SavedGrouping[], g: SavedGrouping): SavedGrouping[] => {
  const next = { column: g.column, name: g.name, groups: g.groups.map(({ name, values }) => ({ name, values })) };
  return saved.some((x) => groupingKey(x) === groupingKey(g)) ? saved.map((x) => (groupingKey(x) === groupingKey(g) ? next : x)) : [...saved, next];
};
export const withoutGrouping = (saved: readonly SavedGrouping[], g: Pick<SavedGrouping, 'column' | 'name'>): SavedGrouping[] => saved.filter((x) => groupingKey(x) !== groupingKey(g));

/**
 * A model's groupings, less what doesn't hold up: a column that can't be grouped, a value the data doesn't have or that is
 * in two groups, a group of everything, and one the spec has already.
 */
export function checkGroupings(raw: unknown, ctx: GroupingContext, seen: Seen, all = Infinity): SavedGrouping[] {
  const had = new Set(groupingsFor({ ...ctx, proposed: [] }, seen, all).map((g) => g.column)), out: SavedGrouping[] = [];
  const text = (x: unknown) => (typeof x === 'string' ? x.trim().replace(/\s+/g, ' ').slice(0, 41) : '');
  for (const g of (Array.isArray(raw) ? raw : []) as Partial<SavedGrouping>[]) {
    const name = text(g?.name), column = g?.column;
    // A column the spec groups already has the words the business uses.
    if (!name || name.length > 40 || typeof column !== 'string' || ctx.fields[column]?.type !== 'category' || had.has(column) || !Array.isArray(g.groups)) continue;
    const values = (seen[column]?.values ?? []).map((x) => x.v), by = new Map(values.map((v) => [norm(v), v])), used = new Set<string>(), names = new Set<string>();
    const groups = g.groups.slice(0, MAX_GROUPS).flatMap((x) => {
      const called = text(x?.name);
      if (!called || called.length > 40 || names.has(norm(called)) || !Array.isArray(x.values)) return [];
      const keep = [...new Set(x.values.flatMap((v) => by.get(norm(String(v))) ?? []))].filter((v) => !used.has(v));
      if (!keep.length || keep.length >= values.length) return [];
      names.add(norm(called));
      for (const v of keep) used.add(v);
      return [{ name: called, values: keep }];
    });
    // Each value on its own is no grouping.
    if (groups.length < 2 || !groups.some((x) => x.values.length > 1)) continue;
    had.add(column);
    out.push({ column, name, groups });
  }
  return out;
}
