import { describe, expect, it } from 'vitest';
import type { ChartSpec } from './chartSpec';
import type { DomainPack, Measure } from './pack';
import { maturesOverTime, maturingNote, newestLower } from './maturing';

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
  it('has none while the newest periods are level or higher, whatever order the rows are in', () => {
    const rates = (...list: number[]) => list.map((rate, i) => ({ m: `2024-0${i + 1}-01`, rate }));
    expect(note(rates(100, 100, 100, 100))).toBeUndefined();
    expect(note(rates(0, 0, 0))).toBeUndefined();
    expect(note(rates(2, 3, 4, 5))).toBeUndefined();
    expect(note(rates(5, 4, 3, 2))).toBeTruthy();
    expect(note(rates(5, 4, 3, 2).reverse())).toBeTruthy();
    expect(note(rates(2, 3, 4, 5).reverse())).toBeUndefined();
  });
});

describe('Whether the newest periods are lower', () => {
  const of = (...list: number[]) => list.map((v, i) => ({ at: `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`, v }));
  it('compares the months too new to judge with the ones before', () => {
    expect(newestLower(of(5, 5, 5, 5, 5, 5, 1, 0), 2)).toBe(true);
    // Rising until they start: the last ones still need explaining.
    expect(newestLower(of(2, 4, 6, 8, 10, 12, 1, 0), 2)).toBe(true);
    expect(newestLower(of(5, 5, 5, 5, 5, 5, 6, 7), 2)).toBe(false);
  });
  it('takes a small difference for noise, and one period for nothing', () => {
    expect(newestLower(of(100, 100, 100, 99), 1)).toBe(false);
    expect(newestLower(of(5))).toBe(false);
    expect(newestLower([])).toBe(false);
    expect(newestLower([{ at: '2024-01-01', v: 9 }, { at: '2024-01-02', v: 1 }])).toBe(false);
  });
  it('skips what is not a number', () => { expect(newestLower([...of(5, 5, 5), { at: '2024-06-01', v: NaN }])).toBe(false); });
});

describe('Which charts can carry the note', () => {
  const derived = [{ name: 'order_month', grain: 'month' }] as unknown as DomainPack['derivedColumns'];
  const over = (field: string, measure: string): ChartSpec => ({ mark: 'line', x: { field }, y: { measure } });
  it('only ones over time, of a measure the pack says takes time', () => {
    expect(maturesOverTime(over('order_month', 'returned'), measures, derived)?.note).toBe('Newer orders had less time.');
    expect(maturesOverTime(over('order_month', 'orders'), measures, derived)).toBeUndefined();
    expect(maturesOverTime(over('region', 'returned'), measures, derived)).toBeUndefined();
  });
});
