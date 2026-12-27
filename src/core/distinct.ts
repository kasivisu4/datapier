// How many different values a column has. Counting them exactly takes time and memory on a large table, so there it is an
// estimate, and says so. Pure.
import { quoteIdent } from './pack';
import type { ColumnProfile } from './types';

/** From this many rows on, different values are estimated. Below it, they are counted. */
export const COUNT_ROWS = 100_000;
export const countsExactly = (rows: number) => rows < COUNT_ROWS;

/** One query for how many different values each column has. Missing ones aren't a value. `count`: what counts them, in this database's SQL. */
export const distinctSql = (columns: readonly string[], from: string, count: (column: string) => string = (c) => `count(DISTINCT ${c})`) =>
  `SELECT ${columns.map((c, i) => `${count(quoteIdent(c))} AS distinct_${i}`).join(', ')} FROM ${from}`;

/** The number as it is written: "180", or "~1,204,000" when it is an estimate. */
export const distinctWords = (c: Pick<ColumnProfile, 'distinct' | 'approx'>) => `${c.approx ? '~' : ''}${Math.round(c.distinct).toLocaleString('en-US')}`;
