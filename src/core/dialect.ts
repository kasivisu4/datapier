// The SQL fragments DataPier writes as text that differ between DuckDB and ClickHouse.
// ADR 0001 lists each one, what Mosaic would need to replace it, and when to hand it back.
// Everything else DataPier writes is the same on both databases (C1 measured it).

export type Dialect = 'duckdb' | 'clickhouse';

let current: Dialect = 'duckdb';

/** The database the open dataset lives in. Set when a dataset opens; one dataset is open at a time. */
export const setDialect = (d: Dialect) => { current = d; };
export const dialect = (): Dialect => current;

const ch = () => current === 'clickhouse';

/** The database's name, for prompts: the model writes SQL in its dialect. */
export const databaseName = () => (ch() ? 'ClickHouse' : 'DuckDB');

/** True when `s` holds `x`. Mosaic maps `contains` for SQL it builds, not for text. */
export const containsSql = (s: string, x: string) => (ch() ? `position(${s}, ${x}) > 0` : `contains(${s}, ${x})`);

/** The `a` of the row with the largest `b`. */
export const argMaxSql = (a: string, b: string) => (ch() ? `argMax(${a}, ${b})` : `arg_max(${a}, ${b})`);
export const argMinSql = (a: string, b: string) => (ch() ? `argMin(${a}, ${b})` : `arg_min(${a}, ${b})`);

/** The exact quantile, between rows (the median of 1 and 2 is 1.5). */
export const quantileContSql = (x: string, p: number) => (ch() ? `quantileExactInclusive(${p})(${x})` : `quantile_cont(${x}, ${p})`);
/** The exact quantile, always one of the values. */
export const quantileDiscSql = (x: string, p: number) => (ch() ? `quantileExactLow(${p})(${x})` : `quantile_disc(${x}, ${p})`);

/** Characters, not bytes: ClickHouse's `length` counts bytes. */
export const textLengthSql = (s: string) => (ch() ? `lengthUTF8(${s})` : `length(${s})`);

/** A date as text, with `%Y` and `%m` (the only ones DataPier uses). */
export const dateTextSql = (d: string, format: string) => (ch() ? `formatDateTime(${d}, '${format}')` : `strftime(${d}, '${format}')`);

/** A date column with no value: ClickHouse's dates can't hold NULL unless asked. */
export const nullDateSql = () => (ch() ? 'CAST(NULL AS Nullable(Date))' : 'NULL::DATE');

export const makeDateSql = (y: string, m: string, d: string) => (ch() ? `makeDate(${y}, ${m}, ${d})` : `make_date(${y}, ${m}, ${d})`);

/** `x` with two decimals, always both: "1.50". */
const twoDecimals = (x: string) => (ch() ? `toDecimalString(CAST(${x} AS Float64), 2)` : `format('{:.2f}', CAST(${x} AS DOUBLE))`);

/** A whole number with thousands separators: "1,234,567". */
export const groupedIntegerSql = (x: string) => (ch()
  ? `concat(if(${x} < 0, '-', ''), reverse(trim(TRAILING ',' FROM replaceRegexpAll(reverse(toString(toInt64(round(abs(CAST(${x} AS Float64)))))), '(\\d{3})', '\\1,'))))`
  : `format('{:,.0f}', CAST(${x} AS DOUBLE))`);

/** A value printed on a chart under a billion: "1,235" from a thousand up, else "12.5" (no trailing zeros). */
export const chartNumberSql = (x: string) =>
  `regexp_replace(CASE WHEN abs(${x}) >= 1000 THEN ${groupedIntegerSql(x)} ELSE ${twoDecimals(x)} END, '\\.0+$|(\\.\\d*[1-9])0+$', '\\1')`;

const SUPER = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/**
 * A number as people read it on a chart: "1.23 × 10¹⁵", "4.50T", "2.10B", else `small`. Same text on both databases.
 * Mosaic has no number formatting, and the label is computed in the chart's own query, so this stays SQL for now.
 */
export function readableSql(v: string, small: string): string {
  const huge = ch()
    ? `toDecimalString(CAST(${v} AS Float64) / pow(10, floor(log10(abs(CAST(${v} AS Float64))))), 2) || ' × 10' || translateUTF8(toString(toInt64(floor(log10(abs(CAST(${v} AS Float64)))))), '0123456789', '${SUPER}')`
    : `split_part(format('{:.2e}', CAST(${v} AS DOUBLE)), 'e', 1) || ' × 10' || translate(CAST(CAST(split_part(format('{:.2e}', CAST(${v} AS DOUBLE)), 'e', 2) AS INTEGER) AS VARCHAR), '0123456789', '${SUPER}')`;
  return `CASE WHEN abs(${v}) >= 1e15 THEN ${huge}`
    + ` WHEN abs(${v}) >= 1e12 THEN ${twoDecimals(`${v} / 1e12`)} || 'T' WHEN abs(${v}) >= 1e9 THEN ${twoDecimals(`${v} / 1e9`)} || 'B' ELSE ${small} END`;
}
