import { expect, it } from 'vitest';
import { COUNT_ROWS, countsExactly, distinctSql, distinctWords } from './distinct';

it('counts different values exactly below 100,000 rows, and marks an estimate', () => {
  expect([countsExactly(180), countsExactly(COUNT_ROWS - 1), countsExactly(COUNT_ROWS)]).toEqual([true, true, false]);
  expect([distinctWords({ distinct: 180 }), distinctWords({ distinct: 1_204_000, approx: true })]).toEqual(['180', '~1,204,000']);
});
it('asks about every column at once, with names quoted', () => {
  expect(distinctSql(['ticket_id', 'a "b"'], 'raw')).toBe('SELECT count(DISTINCT "ticket_id") AS distinct_0, count(DISTINCT "a ""b""") AS distinct_1 FROM raw');
  expect(distinctSql(['x'], 'raw', (c) => `uniqExact(${c})`)).toBe('SELECT uniqExact("x") AS distinct_0 FROM raw');
});
