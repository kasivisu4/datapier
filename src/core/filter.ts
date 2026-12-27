// Filters: which rows a view shows. One small language for the whole dashboard (Layout.filters) and for one
// chart (ChartSpec.filter). Compiled to SQL here, with every literal quoted; the model never writes the SQL.
// Pure: no DOM, no I/O.
import type { Brief } from './types';
import type { FieldInfo } from './semantic';
import { quoteIdent } from './pack';
import { containsSql, dateCastSql, textSql } from './dialect';
import { hasNumber } from './chartSpec';

/** @guide filters 0
 * Three ways to look at part of your data:
 *
 * | | What it narrows | How long it lasts |
 * | --- | --- | --- |
 * | **Select** | The other charts | Until you clear it |
 * | **Filter** | The whole dashboard or one chart | Until you remove it |
 * | **Zoom** | The whole dashboard | Until you zoom out |
 */

/** @guide filters 20 Filter
 * In a chart's options, open [[Filter]]. With a [model](models) connected you can also say it: "only 2024". Filters on the whole dashboard are listed above it.
 *
 * [Checks](checks) ignore filters and always look at all the data.
 */

export type FilterValue = string | number | boolean;

export type Filter = ({ role: string } | { field: string }) & {
  /** Only these values. */
  keep?: FilterValue[];
  /** Everything except these values. */
  drop?: FilterValue[];
  /** A range, both ends included; dates as ISO text. Either end may be left open. */
  min?: FilterValue;
  max?: FilterValue;
  /** Text that holds this, whatever its capitals. */
  contains?: string;
  /** Rows with no value: leave them out, or show only them. */
  missing?: 'drop' | 'only';
  /** What the person called it ("Main sites"). No numbers, like Notes. */
  label?: string;
};

export interface FilterContext {
  brief: Brief;
  fields: Record<string, FieldInfo>;
}

export class FilterError extends Error {}

/** The column a filter reads: a role through the Brief, or a field as named. */
export function filterColumn(f: Filter, brief: Brief): string {
  if ('field' in f) return f.field;
  const b = brief.fields[f.role];
  if (!b || b.kind !== 'role') throw new FilterError(`There is no role "${f.role}" in this Brief.`);
  if (!b.value) throw new FilterError(`${b.label} isn't set in the Brief.`);
  return b.value;
}

/** The key a filter is stored under: one filter per column per scope. */
export const filterKey = (f: Filter) => ('role' in f ? `role:${f.role}` : `field:${f.field}`);

/** Replace the filter on the same column, or add it. */
export function setFilter(list: readonly Filter[], f: Filter): Filter[] {
  const at = list.findIndex((x) => filterKey(x) === filterKey(f));
  return at < 0 ? [...list, f] : list.map((x, i) => (i === at ? f : x));
}

const lit = (v: FilterValue) => (typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NULL') : typeof v === 'boolean' ? String(v) : textSql(String(v)));

/** Check one filter against the data's columns, and say how to fix it. */
export function checkFilter(f: Filter, ctx: FilterContext): string {
  const col = filterColumn(f, ctx.brief);
  const known = Object.keys(ctx.fields).length > 0;
  const info = ctx.fields[col];
  if (known && !info) throw new FilterError(`This data has no column "${col}".`);
  const kinds = [f.keep?.length, f.drop?.length, f.min !== undefined || f.max !== undefined, f.contains?.trim(), f.missing].filter(Boolean).length;
  if (kinds === 0) throw new FilterError('A filter needs keep, drop, min/max, contains or missing.');
  if (kinds > 1) throw new FilterError('Use one of keep, drop, min/max, contains or missing per filter.');
  if (f.contains && (info?.type === 'number' || info?.type === 'time')) throw new FilterError(`"${col}" is a ${info.type}: contains needs text. Use min and max.`);
  if ((f.min !== undefined || f.max !== undefined) && info && info.type !== 'number' && info.type !== 'time') {
    throw new FilterError(`"${col}" is a ${info.type}: a range needs numbers or dates. Use keep or drop.`);
  }
  for (const end of info?.type === 'number' ? [f.min, f.max] : []) {
    if (end !== undefined && (String(end).trim() === '' || !Number.isFinite(Number(end)))) throw new FilterError(`"${end}" is not a plain number. Write it with digits only, such as 10000 or 0.5.`);
  }
  if (f.label && hasNumber(f.label)) throw new FilterError(`A filter's label can't contain numbers ("${f.label}"); the values it uses are shown beside it.`);
  return col;
}

/** One filter as a SQL condition. Dates compare as dates; text compares as text. */
export function filterCondition(f: Filter, ctx: FilterContext): string {
  const col = checkFilter(f, ctx);
  const info = ctx.fields[col];
  const c = quoteIdent(col);
  // Values arrive as JSON: a number column may get "12" and a text column 12; compare as text unless numeric.
  const asText = !info || info.type === 'category' || info.type === 'id' || info.type === 'flag';
  const expr = asText ? `CAST(${c} AS VARCHAR)` : c;
  const v = (x: FilterValue) => (asText ? lit(String(x)) : info?.type === 'time' ? dateCastSql(lit(String(x))) : lit(x));
  if (f.keep?.length) return `${expr} IN (${f.keep.map(v).join(', ')})`;
  if (f.drop?.length) return `(${expr} NOT IN (${f.drop.map(v).join(', ')}) OR ${c} IS NULL)`;
  if (f.contains) return containsSql(`lower(CAST(${c} AS VARCHAR))`, `lower(${textSql(f.contains.trim())})`);
  if (f.missing) return f.missing === 'only' ? `${c} IS NULL` : `${c} IS NOT NULL`;
  // Ten in the morning on the last day is still that day.
  const parts = [f.min !== undefined && `${c} >= ${v(f.min)}`, f.max !== undefined && `${info?.clock ? dateCastSql(c) : c} <= ${v(f.max)}`].filter(Boolean);
  return parts.join(' AND ');
}

/** A WHERE clause that also asks for this. Either may be ''. */
export const andWhere = (where: string, also: string) => (also ? `${where ? `${where} AND` : 'WHERE'} (${also})` : where);

/** A WHERE clause for a list of filters (all must hold), or '' for none. */
export function filterWhere(filters: readonly Filter[] | undefined, ctx: FilterContext): string {
  if (!filters?.length) return '';
  return `WHERE ${filters.map((f) => `(${filterCondition(f, ctx)})`).join(' AND ')}`;
}

/**
 * Filtered rows under the view's own name, so SQL written against the view reads them unchanged. The body
 * stays a subquery, so a WITH of its own still works. `main.` is the real view, not this one.
 */
export function scopeSql(body: string, view: string, where: string): string {
  return `WITH ${quoteIdent(view)} AS (SELECT * FROM main.${quoteIdent(view)} ${where}) SELECT * FROM (${body}\n) AS answer`;
}

/** SQL that reads around that scope (the raw table, or the view through its schema) sees unfiltered rows. */
export function readsAround(sql: string, rawTable: string): boolean {
  const text = sql.replace(/'(?:[^']|'')*'/g, "''");
  return new RegExp(`\\b(from|join)\\s+(("?memory"?\\.)?"?main"?\\.|"?${rawTable}\\b)`, 'i').test(text);
}

/** The values a keep or drop filter names. */
export const filterValues = (f: Filter): FilterValue[] => f.keep ?? f.drop ?? [];

/** How the ends of a range are written: grouped for people ("10,000"), a year as a year ("2020"), or as they are, for a model, which may send them back. */
export type RangeWords = 'grouped' | 'year' | 'exact';

/** One end of a range. Every digit stays, however it is written: an end that is rounded names other rows. Dates are as they are. */
export function filterEnd(v: FilterValue | undefined, as: RangeWords = 'grouped'): string {
  const text = String(v).trim();
  if (as !== 'grouped' || !/^-?\d+(\.\d+)?$/.test(text)) return text;
  const [whole, part] = text.split('.');
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${part ? `.${part}` : ''}`;
}

/** A filter in a few words, for a chip and the model: "Store: not Main sites (14)", "Issue date: 2024-01-01 to 2024-12-31". */
export function describeFilter(f: Filter, columnLabel: string, as: RangeWords = 'grouped'): string {
  const named = (list: FilterValue[]) => (f.label ? `${f.label} (${list.length})` : list.length <= 5 ? list.join(', ') : `${list.slice(0, 4).join(', ')} +${list.length - 4}`);
  if (f.keep?.length) return `${columnLabel}: ${named(f.keep)}`;
  if (f.drop?.length) return `${columnLabel}: not ${named(f.drop)}`;
  if (f.contains) return `${columnLabel}: contains “${f.contains}”`;
  if (f.missing) return `${columnLabel}: ${f.missing === 'only' ? 'only missing' : 'not missing'}`;
  const range = f.min !== undefined && f.max !== undefined ? `${filterEnd(f.min, as)} to ${filterEnd(f.max, as)}` : f.min !== undefined ? `from ${filterEnd(f.min, as)}` : `up to ${filterEnd(f.max, as)}`;
  return `${columnLabel}: ${f.label ? `${f.label} (${range})` : range}`;
}

/** The same, with the name the Brief has for the column, as people read it. */
export function filterSays(f: Filter, brief: Brief, fields: Record<string, FieldInfo>): string {
  let col: string;
  try { col = filterColumn(f, brief); } catch { col = 'role' in f ? f.role : f.field; }
  return describeFilter(f, ('role' in f ? brief.fields[f.role]?.label : undefined) ?? col, fields[col]?.grain === 'year' ? 'year' : 'grouped');
}

/** A short, stable hash of filters, for view names: Mosaic caches by SQL text, so new filters need a new name. */
export function filterHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36).slice(0, 6);
}
