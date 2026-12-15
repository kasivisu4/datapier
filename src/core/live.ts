/** @guide data 15 Live from ClickHouse
 * Instead of copying, choose **Open live** under the query on the start page. The rows stay in ClickHouse, and every chart, number, Check and answer is a query there, so a table of any size works. The header says **● Live** and how many rows; a dataset in the browser says **Loaded**.
 *
 * - **Every query only reads,** as when copying. DataPier creates nothing on the server: its views are written into each query.
 * - **The profile** comes from one query: each column's type, nulls, about how many distinct values, its range, and the commonest values of columns with few.
 * - **The SQL panel and the model** write ClickHouse's SQL on a Live dataset, and it goes to the server as written. What it can read is up to the user's grants on the server.
 * - **Sharing** needs the rows in the browser. Choose the **● Live** badge, then **Copy these rows into the browser**.
 * - **Dates and times**: use `Date` or `DateTime64` columns. A plain `DateTime` reaches the charts as seconds.
 */

// A Live dataset: its rows stay in ClickHouse and every query runs there. ClickHouse may only read, so DataPier's
// views are never created on the server: each is recorded, and written into every query that reads it as a subquery
// (C1 measured that this works, nested too). Pure: only SQL text.
import { quoteIdent } from './pack';

/** SQL keywords that can follow a table where an alias might be. */
const NOT_ALIAS = new Set([
  'where', 'group', 'order', 'limit', 'having', 'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'on', 'using',
  'union', 'except', 'intersect', 'window', 'qualify', 'settings', 'format', 'final', 'sample', 'array', 'prewhere', 'natural',
  'any', 'all', 'semi', 'anti', 'asof', 'global', 'offset', 'into', 'with',
]);

const unquote = (name: string) => (name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name);

/** Text inside quotes is set aside so a view's name in a string is left alone. */
function maskStrings(sql: string): { text: string; put: (s: string) => string } {
  const kept: string[] = [];
  const text = sql.replace(/'(?:[^'\\]|\\.|'')*'/g, (s) => `'\u0000${kept.push(s) - 1}\u0000'`);
  return { text, put: (s) => s.replace(/'\u0000(\d+)\u0000'/g, (_, i) => kept[Number(i)]) };
}

/** Names the query defines itself in WITH: inside it, these names mean the query's own, not a view. */
function ownNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const m of text.matchAll(/(?:\bWITH\s+(?:RECURSIVE\s+)?|,\s*)("(?:[^"]|"")+"|[A-Za-z_]\w*)\s+AS\s*\(/gi)) names.add(unquote(m[1]).toLowerCase());
  return names;
}

/**
 * `sql` with every view it reads written in as a subquery. `views` maps a view's name to its SELECT; `raw` is the
 * dataset's own query, written in as it is (it reads ClickHouse's tables, never these views). `main.name` always
 * means the view, even where the query names something of its own the same (see `scopeSql`).
 */
export function inlineViews(sql: string, views: Readonly<Record<string, string>>, raw: string, rawName: string): string {
  const known = new Map<string, string>(Object.entries(views).map(([k, v]) => [k.toLowerCase(), v]));
  const bodyOf = (name: string, depth: number): string => {
    if (name === rawName.toLowerCase()) return raw;
    if (depth > 20) throw new Error(`The view "${name}" reads itself.`);
    return write(known.get(name)!, depth + 1);
  };
  const write = (text0: string, depth: number): string => {
    const { text, put } = maskStrings(text0);
    const own = ownNames(text);
    const isView = (name: string) => known.has(name) || name === rawName.toLowerCase();
    // DESCRIBE of a view by its name alone, as Mosaic asks for a table's columns.
    const described = text.replace(/^(\s*DESC(?:RIBE)?\s+(?:TABLE\s+)?)("(?:[^"]|"")+"|[A-Za-z_]\w*)\s*;?\s*$/i, (all, head: string, name: string) =>
      (isView(unquote(name).toLowerCase()) ? `${head}(${bodyOf(unquote(name).toLowerCase(), depth)})` : all));
    const out = described.replace(
      /\b(FROM|JOIN)(\s+)((?:"?main"?\.)?)("(?:[^"]|"")+"|[A-Za-z_]\w*)(?!\s*\()(\s+(?:AS\s+)?("(?:[^"]|"")+"|[A-Za-z_]\w*))?/gi,
      (all, kw: string, gap: string, schema: string, name: string, after: string | undefined, alias: string | undefined) => {
        const key = unquote(name).toLowerCase();
        if (!isView(key) || (!schema && own.has(key))) return all;
        const named = alias != null && (/^\s+AS\s/i.test(after!) || !NOT_ALIAS.has(alias.toLowerCase()));
        return `${kw}${gap}(${bodyOf(key, depth)}) AS ${named ? alias : quoteIdent(unquote(name))}${named ? '' : after ?? ''}`;
      },
    );
    return put(out);
  };
  return write(sql, 0);
}

/** ClickHouse's type in the names the rest of DataPier reads (DuckDB's), so charts and packs treat columns alike. */
export function liveType(type: string): string {
  const t = type.trim();
  const wrapped = /^(?:Nullable|LowCardinality)\((.*)\)$/.exec(t);
  if (wrapped) return liveType(wrapped[1]);
  if (/^U?Int(8|16|32)$/.test(t)) return 'INTEGER';
  if (/^U?Int(64|128|256)$/.test(t)) return 'BIGINT';
  if (/^(Float|BFloat)\d+$/.test(t)) return 'DOUBLE';
  const decimal = /^Decimal(?:\d+)?\((\d+)(?:,\s*(\d+))?\)$/.exec(t);
  if (decimal) return `DECIMAL(${decimal[1]},${decimal[2] ?? 0})`;
  if (/^Date(32)?$/.test(t)) return 'DATE';
  if (/^DateTime/.test(t)) return 'TIMESTAMP';
  if (t === 'Bool') return 'BOOLEAN';
  return 'VARCHAR';
}

/** Types ClickHouse can't take min and max of. Those columns get only their nulls and distinct count. */
const unordered = (type: string) => /^(?:Nullable\()?(Array|Map|Tuple|Nested|JSON|Object|Variant|Dynamic|AggregateFunction)/.test(type);

/**
 * One query for what a profile needs of every column: rows, nulls, about how many distinct values, the smallest,
 * the largest and the average of numbers. `uniq` is approximate, as DuckDB's `approx_unique` is.
 */
export function liveProfileSql(columns: { name: string; type: string }[], from: string): string {
  const parts = ['count() AS n'];
  columns.forEach((c, i) => {
    const q = quoteIdent(c.name);
    parts.push(`countIf(isNull(${q})) AS null_${i}`, `uniq(${q}) AS distinct_${i}`);
    if (unordered(c.type)) return;
    parts.push(`toString(min(${q})) AS min_${i}`, `toString(max(${q})) AS max_${i}`);
    if (/^(DOUBLE|INTEGER|BIGINT|DECIMAL)/.test(liveType(c.type))) parts.push(`avg(${q}) AS avg_${i}`);
  });
  return `SELECT ${parts.join(', ')} FROM ${from}`;
}
