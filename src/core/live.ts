/** @guide data 16 Live from ClickHouse
 * Instead of copying, choose **Open live** under the query on the start page. The rows stay in ClickHouse, and every chart, number, Check and answer is a query there, so a table of any size works. The header says **● Live** and how many rows; a dataset in the browser says **Loaded**.
 *
 * - **Every query only reads,** as when copying. DataPier creates nothing on the server: its views are written into each query.
 * - **The same numbers as copying:** columns arrive as the copy sends them (an Enum as its text), and missing values stay missing.
 * - **The profile** comes from a few queries: each column's type, nulls, about how many distinct values, its range, the commonest values of columns with few, and whether a date column is quarterly.
 * - **The SQL panel and the model** write ClickHouse's SQL on a Live dataset, and it goes to the server as written. What it can read is up to the user's grants on the server. SQL that calls a table function reaching past the server, such as `url` or `s3`, is blocked.
 * - **Sharing** needs the rows in the browser. Choose the **● Live** badge, then **Copy these rows into the browser**.
 */

// A Live dataset: its rows stay in ClickHouse and every query runs there. ClickHouse may only read, so DataPier's
// views are never created on the server: each is recorded, and every query runs under a WITH that defines them.
// Pure: only SQL text.
import { quoteIdent } from './pack';

/**
 * SQL with its strings and comments set aside, so nothing in them is read as code. ClickHouse reads backslash
 * escapes in strings ('it\\'s'), and a quote in a comment ("-- the view's rows") starts no string.
 */
export function maskSql(sql: string): { text: string; put: (s: string) => string } {
  const kept: string[] = [];
  const text = sql.replace(/'(?:[^'\\]|\\.|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (s) => `\u0000${kept.push(s) - 1}\u0000`);
  return { text, put: (t) => t.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]) };
}

const NAME = '"(?:[^"]|"")+"|`(?:[^`]|``)+`|[A-Za-z_]\\w*';
const plain = (name: string) => (/^["`]/.test(name) ? name.slice(1, -1).replaceAll(name[0] + name[0], name[0]) : name).toLowerCase();

/** Types a CAST may be given as Nullable(…): plain ones, not those that hold others or are wrapped already. */
const PLAIN_TYPE = /^(?!(?:Nullable|LowCardinality|Array|Map|Tuple|Nested|JSON|Object|Variant|Dynamic)\b)[A-Za-z_][\w ]*(?:\([^()]*\))?$/i;

/**
 * Every `CAST(x AS T)` in masked SQL as `CAST(x AS Nullable(T))`. ClickHouse's CAST to a plain type throws on
 * NULL ("Cannot convert NULL value to non-Nullable type") where DuckDB's gives NULL, and the setting that changes
 * that (cast_keep_nullable) is refused for a user who may only read.
 */
export function nullableCasts(text: string): string {
  const m = /\bCAST\s*\(/i.exec(text);
  if (!m) return text;
  const open = m.index + m[0].length - 1;
  let depth = 0, close = -1, as = -1;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) { close = i; break; } else if (depth === 1 && /\s/.test(c) && /^\s+AS\s/i.test(text.slice(i, i + 5))) as = i;
  }
  if (close < 0 || as < 0) return text.slice(0, open + 1) + nullableCasts(text.slice(open + 1));
  const type = text.slice(as, close).replace(/^\s+AS\s+/i, '').trim();
  const head = `${text.slice(0, open + 1)}${nullableCasts(text.slice(open + 1, as))}`;
  return `${head} AS ${PLAIN_TYPE.test(type) ? `Nullable(${type})` : type}${nullableCasts(text.slice(close))}`;
}

/**
 * `sql` as ClickHouse should run it on a Live dataset: under a WITH that defines the dataset's own query (`raw`)
 * and every view, so any way the SQL names a view (quoted, in backticks, in a comma join, in a subquery) reads the
 * view and never a server table of the same name. A WITH of the query's own may reuse a view's name: it is a
 * subquery, so its body still reads the view. `main.name` (see `scopeSql`) means the view.
 */
export function withViews(sql: string, views: Readonly<Record<string, string>>, raw: string, rawName: string): string {
  const names = new Set([rawName, ...Object.keys(views)].map((n) => n.toLowerCase()));
  const nullable = (s: string) => { const m = maskSql(s); return m.put(nullableCasts(m.text)); };
  // The dataset's own query is sent as it was written; DataPier's views and the query get casts that keep NULL.
  const ctes = [[rawName, raw], ...Object.entries(views).map(([n, body]) => [n, nullable(body)])]
    .map(([n, body]) => `${quoteIdent(n)} AS (\n${body}\n)`).join(',\n');
  const { text: masked, put } = maskSql(sql.trim().replace(/;\s*$/, ''));
  const text = nullableCasts(masked);
  const code = text.replace(new RegExp(`(?:"main"|\`main\`|\\bmain)\\s*\\.\\s*(?=(${NAME}))`, 'gi'), (all, name: string) => (names.has(plain(name)) ? '' : all));
  const describe = /^\s*DESC(?:RIBE)?\s+(?:TABLE\s+)?/i.exec(code);
  if (describe) {
    const rest = put(code.slice(describe[0].length));
    const select = /^\s*(SELECT|WITH|FROM|\()/i.test(rest) ? `SELECT * FROM (\n${rest}\n)` : `SELECT * FROM ${rest}`;
    return `DESCRIBE (WITH ${ctes}\n${select})`;
  }
  return `WITH ${ctes}\nSELECT * FROM (\n${put(code)}\n)`;
}

/**
 * Table functions a Live answer may use: they make rows from nothing or read what the query could read anyway.
 * Every other one reaches past the server's own tables (url, s3, remote, file, mysql, executable, …), and a user
 * whose read-only level lets settings change (readonly=2) may still call them, so rows could be sent elsewhere.
 */
const SAFE_TABLE_FUNCTIONS = new Set(['numbers', 'numbers_mt', 'zeros', 'zeros_mt', 'values', 'generateseries', 'generate_series', 'generaterandom', 'primes', 'null', 'view', 'merge', 'format', 'sqlstandardvalues']);

/**
 * The table functions `sql` calls that reach past the server's own tables. `tableFunctions` are the server's
 * (system.table_functions); a call is any of those names before a bracket, outside strings and comments.
 */
export function outsideCalls(sql: string, tableFunctions: readonly string[]): string[] {
  const outside = new Set(tableFunctions.map((f) => f.toLowerCase()).filter((f) => !SAFE_TABLE_FUNCTIONS.has(f)));
  const found = new Set<string>();
  for (const m of maskSql(sql).text.matchAll(new RegExp(`(${NAME})\\s*\\(`, 'g'))) if (outside.has(plain(m[1]))) found.add(m[1].replace(/^[`"]|[`"]$/g, ''));
  return [...found];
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
 * the largest and the average of numbers. `uniq` is approximate, as DuckDB's `approx_unique` is, so a small table is counted again exactly (core/distinct.ts).
 */
export function liveProfileSql(columns: { name: string; type: string }[], from: string): string {
  const parts = ['count() AS n'];
  columns.forEach((c, i) => {
    const q = quoteIdent(c.name);
    parts.push(`countIf(isNull(${q})) AS null_${i}`, `uniq(${q}) AS distinct_${i}`);
    if (unordered(c.type)) return;
    parts.push(`toString(min(${q})) AS min_${i}`, `toString(max(${q})) AS max_${i}`);
    if (/^(DOUBLE|INTEGER|BIGINT|DECIMAL)/.test(liveType(c.type))) parts.push(`avg(toFloat64(${q})) AS avg_${i}`);
  });
  return `SELECT ${parts.join(', ')} FROM ${from}`;
}
