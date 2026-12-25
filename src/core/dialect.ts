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

/** Text as an SQL string. ClickHouse also reads a backslash as an escape, so `C:\temp` needs it doubled there. */
export const textSql = (s: string) => `'${(ch() ? s.replaceAll('\\', '\\\\') : s).replaceAll("'", "''")}'`;

/** True when `s` holds `x`. Mosaic maps `contains` for SQL it builds, not for text. */
export const containsSql = (s: string, x: string) => (ch() ? `position(${s}, ${x}) > 0` : `contains(${s}, ${x})`);

/** The `a` of the row with the largest `b`. */
export const argMaxSql = (a: string, b: string) => (ch() ? `argMax(${a}, ${b})` : `arg_max(${a}, ${b})`);
export const argMinSql = (a: string, b: string) => (ch() ? `argMin(${a}, ${b})` : `arg_min(${a}, ${b})`);

/** The exact quantile, between rows (the median of 1 and 2 is 1.5). ClickHouse's takes floats only, not Decimal or Int128. */
export const quantileContSql = (x: string, p: number) => (ch() ? `quantileExactInclusive(${p})(toFloat64(${x}))` : `quantile_cont(${x}, ${p})`);
/**
 * The exact quantile, always one of the values: the one at place floor((n − 1) × p) in order, as DuckDB picks it.
 * ClickHouse's own pick another place, and take no dates, so it sorts the values itself.
 */
export const quantileDiscSql = (x: string, p: number) => (ch()
  ? `if(count(${x}) = 0, NULL, arrayElement(arraySort(groupArray(${x})), toUInt64(floor((count(${x}) - 1) * ${p})) + 1))`
  : `quantile_disc(${x}, ${p})`);

/** Characters, not bytes: ClickHouse's `length` counts bytes. */
export const textLengthSql = (s: string) => (ch() ? `lengthUTF8(${s})` : `length(${s})`);

/** A date as text, with `%Y` and `%m` (the only ones DataPier uses). */
export const dateTextSql = (d: string, format: string) => (ch() ? `formatDateTime(${d}, '${format}')` : `strftime(${d}, '${format}')`);

/**
 * ClickHouse's `Date` holds 1970 to 2149 only, and wraps or clamps the rest; `Date32` holds 1900 to 2299.
 * (Live queries keep NULL through a cast, so a missing date stays missing: see `liveSend`.)
 */
const DATE = () => (ch() ? 'Date32' : 'DATE');

/** A date column with no value: ClickHouse's dates can't hold NULL unless asked. */
export const nullDateSql = () => (ch() ? 'CAST(NULL AS Nullable(Date32))' : 'NULL::DATE');

/** `x` as a date; with `orNull`, NULL where it is no date. */
export const dateCastSql = (x: string, orNull = false) => `${orNull ? 'TRY_CAST' : 'CAST'}(${x} AS ${DATE()})`;

export const makeDateSql = (y: string, m: string, d: string) => (ch() ? `makeDate32(${y}, ${m}, ${d})` : `make_date(${y}, ${m}, ${d})`);

/** The start of `unit` holding `x`, as a date. ClickHouse's `date_trunc('day')` gives a DateTime, which charts read as a number. */
export const truncSql = (unit: string, x: string) => (ch() ? `toDate32(date_trunc('${unit}', ${x}))` : `date_trunc('${unit}', ${x})`);

// ClickHouse's printf rounds as DuckDB's format does (both print the exact binary value), so the text is the same.

/** `x` with `digits` decimals, always all of them: "1.50". With `grouped`, thousands separators too: "1,000.00". */
function fixed(x: string, digits: number, grouped = false): string {
  if (!ch()) return `format('{:${grouped ? ',' : ''}.${digits}f}', CAST(${x} AS DOUBLE))`;
  const text = `printf('%.${digits}f', abs(CAST(${x} AS Float64)))`;
  if (!grouped) return `printf('%.${digits}f', CAST(${x} AS Float64))`;
  const whole = `splitByChar('.', ${text})[1]`;
  const groupedWhole = `reverse(trim(TRAILING ',' FROM replaceRegexpAll(reverse(${whole}), '(\\d{3})', '\\1,')))`;
  return `concat(if(CAST(${x} AS Float64) < 0, '-', ''), ${groupedWhole}${digits ? ` || '.' || splitByChar('.', ${text})[2]` : ''})`;
}

/** A whole number with thousands separators: "1,234,567". */
export const groupedIntegerSql = (x: string) => fixed(x, 0, true);

/** A value printed on a chart under a billion: "1,235" from a thousand up, else "12.5" (no trailing zeros). */
export const chartNumberSql = (x: string) =>
  `regexp_replace(CASE WHEN abs(${x}) >= 1000 THEN ${groupedIntegerSql(x)} ELSE ${fixed(x, 2, true)} END, '\\.0+$|(\\.\\d*[1-9])0+$', '\\1')`;

/**
 * `x` rounded to two decimals, as text the way DuckDB prints the number: half away from zero, "12.0" for a whole
 * float, "12" for an integer column.
 */
export const roundedTextSql = (x: string) => {
  if (!ch()) return `CAST(round(${x}, 2) AS VARCHAR)`;
  const r = `(sign(${x}) * floor(abs(toFloat64(${x})) * 100 + 0.5) / 100)`;
  return `if(match(toTypeName(${x}), 'Int'), toString(${x}), toString(${r}) || if(${r} = floor(${r}) AND isFinite(${r}), '.0', ''))`;
};

const SUPER = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/**
 * A number as people read it on a chart: "1.23 × 10¹⁵", "4.50T", "2.10B", else `small`. Same text on both databases.
 * Mosaic has no number formatting, and the label is computed in the chart's own query, so this stays SQL for now.
 */
export function readableSql(v: string, small: string): string {
  const huge = ch()
    ? `splitByChar('e', printf('%.2e', CAST(${v} AS Float64)))[1] || ' × 10' || translateUTF8(toString(toInt32(splitByChar('e', printf('%.2e', CAST(${v} AS Float64)))[2])), '0123456789', '${SUPER}')`
    : `split_part(format('{:.2e}', CAST(${v} AS DOUBLE)), 'e', 1) || ' × 10' || translate(CAST(CAST(split_part(format('{:.2e}', CAST(${v} AS DOUBLE)), 'e', 2) AS INTEGER) AS VARCHAR), '0123456789', '${SUPER}')`;
  // Nothing to write a power of ten from: a sum over infinity or NaN.
  const finite = ch() ? `isFinite(toFloat64(${v}))` : `isfinite(CAST(${v} AS DOUBLE))`;
  return `CASE WHEN NOT ${finite} THEN '–' WHEN abs(${v}) >= 1e15 THEN ${huge}`
    + ` WHEN abs(${v}) >= 1e12 THEN ${fixed(`${v} / 1e12`, 2)} || 'T' WHEN abs(${v}) >= 1e9 THEN ${fixed(`${v} / 1e9`, 2)} || 'B' ELSE ${small} END`;
}
