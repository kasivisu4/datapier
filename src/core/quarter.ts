// Quarters written as text ("2026-Q1", "2027Q2", "Q3 2025", "1Q 2026"), which DuckDB reads as names. Loading turns a
// column of them into dates, each the first day of its quarter, so it can be drawn over time. Pure: only SQL.
import { quoteIdent } from './pack';
import { makeDateSql } from './dialect';

const YEAR = '((?:1[5-9]|20|21)[0-9]{2})';
const GAP = '[ ._/-]*';
/** Year first, then quarter first, then "1Q 2026". Each has the year and the quarter's number as groups. */
const WAYS = [
  { re: `^${YEAR}${GAP}[qQ]([1-4])$`, year: 1, quarter: 2 },
  { re: `^[qQ]([1-4])${GAP}${YEAR}$`, year: 2, quarter: 1 },
  { re: `^([1-4])[qQ]${GAP}${YEAR}$`, year: 2, quarter: 1 },
];
const trimmed = (column: string) => `trim(${quoteIdent(column)})`;
const is = (column: string) => `(${WAYS.map((w) => `regexp_matches(${trimmed(column)}, '${w.re}')`).join(' OR ')})`;

/** The first value in each of these text columns: a cheap look before reading any of them in full. */
export const firstValuesSql = (table: string, columns: string[]) =>
  `SELECT ${columns.map((c, i) => `(SELECT ${quoteIdent(c)} FROM ${table} WHERE ${trimmed(c)} <> '' LIMIT 1) AS c${i}`).join(', ')}`;

export const looksLikeQuarter = (v: unknown) => typeof v === 'string' && WAYS.some((w) => new RegExp(w.re).test(v.trim()));

/** Whether every value in a column is a quarter. One that isn't keeps the whole column as text: nothing is dropped. */
export const allQuartersSql = (table: string, column: string) => `SELECT coalesce(bool_and(${is(column)}), false) AS ok FROM ${table} WHERE ${trimmed(column)} <> ''`;

export const toDatesSql = (table: string, column: string) =>
  `ALTER TABLE ${table} ALTER ${quoteIdent(column)} SET DATA TYPE DATE USING CASE ${WAYS.map((w) => {
    const part = (g: number) => `CAST(regexp_extract(${trimmed(column)}, '${w.re}', ${g}) AS INTEGER)`;
    return `WHEN regexp_matches(${trimmed(column)}, '${w.re}') THEN ${makeDateSql(part(w.year), `${part(w.quarter)} * 3 - 2`, '1')}`;
  }).join(' ')} END`;

/** Whether a date column only ever holds the first day of a quarter, and not just of a year. */
export const isQuarterlySql = (table: string, column: string) => {
  const c = quoteIdent(column);
  return `SELECT coalesce(bool_and(${c} = date_trunc('quarter', ${c})) AND bool_or(month(${c}) <> 1) AND count(DISTINCT ${c}) > 2, false) AS ok FROM ${table}`;
};
