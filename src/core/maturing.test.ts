import { describe, expect, it } from 'vitest';
import type { Measure } from './pack';
import { maturingNote } from './maturing';

const measures = [
  { id: 'returned', label: 'Return rate', sql: 'sum(returned) / count(*)', unit: '%', uses: [], matures: { base: 'count(*)', hits: 'sum(returned)', asOf: { of: 'max(d)', from: 't' }, since: 'x', note: 'Newer orders had less time.' } },
  { id: 'orders', label: 'Orders', sql: 'count(*)', unit: 'count', uses: [] },
] as Measure[];
const sql = 'SELECT m, 100.0 * SUM("returned") / count(*) AS rate FROM v GROUP BY 1';
const note = (rows: Record<string, unknown>[], q = sql) => maturingNote(q, rows, Object.keys(rows[0] ?? {}), measures);

describe('A result over time of something that takes time to happen', () => {
  it('carries the note, however its periods are written', () => {
    for (const [a, b] of [['2024-01-01', '2024-02-01'], ['2024-01', '2024-02'], ['2024-Q1', '2024-Q2'], ['2023', '2024'], [new Date('2024-01-01'), new Date('2024-02-01')]]) expect(note([{ m: a, rate: 2 }, { m: b, rate: 1 }])).toBe('Newer orders had less time.');
    expect(note([{ year: 2023, rate: 2 }, { year: 2024, rate: 1 }])).toBeTruthy();
  });
  it('has none by category, for one period, or for another measure', () => {
    expect(note([{ m: 'A', rate: 2 }, { m: 'B', rate: 1 }])).toBeUndefined();
    expect(note([{ m: '2024-01-01', rate: 2 }])).toBeUndefined();
    expect(note([{ m: '2024-01-01', n: 2 }, { m: '2024-02-01', n: 1 }], 'SELECT m, count(*) n FROM v GROUP BY 1')).toBeUndefined();
    expect(note([])).toBeUndefined();
  });
});
