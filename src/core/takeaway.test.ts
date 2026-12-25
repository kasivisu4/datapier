import { describe, expect, it } from 'vitest';
import type { ChartShape } from './chartShape';
import { dashboardLine, lineOf, lineOfRows, needsLine, NO_LINE, NO_ROWS, ownTakeaway, shownTakeaway } from './takeaway';

const ai = { text: 'The north sells most', suggested: true as const };
const bars: ChartShape = { type: 'bar-by-category', x: 'region', y: 'avg(price)', yLabel: 'Average price' };
const months: ChartShape = { type: 'line-over-time', x: 'day', y: 'count(*)', yLabel: 'Rows', period: 'month' };
const price = { name: 'average price' };

describe('A takeaway while the dashboard is narrowed', () => {
  it('is worked out again when an AI wrote it, and the saved words are back when the filters clear', () => {
    const line = 'Average price is highest for South, at 9, and lowest for East, at 2.';
    expect(shownTakeaway(ai, 'abc', line)).toEqual({ text: line, suggested: true, computed: true });
    // A line still at hand from the last filter is not shown over all rows.
    expect(shownTakeaway(ai, '', line)).toEqual(ai);
  });
  it('keeps the saved words until the new line is there', () => {
    expect(shownTakeaway(ai, 'abc')).toEqual(ai);
  });
  it('never changes the words of a person, written, edited or accepted', () => {
    for (const rows of ['', 'abc', "abc|region = 'North'"]) {
      expect(needsLine({ text: 'Mine' }, rows)).toBe(false);
      expect(shownTakeaway({ text: 'Mine' }, rows, 'Something else')).toEqual({ text: 'Mine' });
    }
  });
  it('keeps what an AI wrote under a filter while that filter is on', () => {
    const under = { ...ai, rows: 'abc' };
    expect(shownTakeaway(under, 'abc', 'Something else')).toEqual(ai);
    expect(shownTakeaway(under, 'xyz', 'New')?.text).toBe('New');
    expect(shownTakeaway(under, '', 'All')?.text).toBe('All');
  });
  it('is nothing without a takeaway', () => { expect(shownTakeaway(undefined, 'abc', 'x')).toBeUndefined(); });
});

describe('A chart nobody wrote about', () => {
  it('has the line worked out from its rows, filtered or not, and never as an AI\'s', () => {
    for (const rows of ['', 'abc']) expect(ownTakeaway(rows, 'Rows is highest for East, at 2.')).toEqual({ text: 'Rows is highest for East, at 2.', computed: true });
  });
  it('says nothing while there is no line, and blames no filter when there is none', () => {
    expect(ownTakeaway('')).toBeUndefined();
    expect(ownTakeaway('abc', NO_LINE)).toBeUndefined();
    expect(ownTakeaway('', NO_ROWS)).toBeUndefined();
    expect(ownTakeaway('abc', NO_ROWS)?.text).toBe(NO_ROWS);
  });
});

describe('The line worked out from the rows', () => {
  const rows = [{ c: 'East', v: 2 }, { c: 'North', v: 7.5 }, { c: 'South', v: 9 }];
  it('names the highest and the lowest category', () => {
    expect(lineOf(bars, rows, price)).toBe('Average price is highest for South, at 9, and lowest for East, at 2.');
    expect(lineOf(bars, rows, { ...price, percent: true })).toContain('at 9%, and');
    expect(lineOf(bars, rows, { name: 'sales', written: { before: '$', after: 'M' } })).toContain('at $9M, and');
    expect(lineOf(bars, [{ c: 'a', v: -1 }, { c: 'b', v: 2 }], { name: 'share', percent: true, relative: true })).toBe('Share is highest for b, at +2 points, and lowest for a, at −1 points.');
  });
  it('leaves out a lowest one the chart does not draw', () => {
    expect(lineOf(bars, rows, price, 2)).toBe('Average price is highest for South, at 9.');
  });
  it('says when one is left, when all are level, and when none are', () => {
    expect(lineOf(bars, rows.slice(0, 1), price)).toBe('Average price is 2 for East, the only one shown.');
    expect(lineOf(bars, [{ c: 'a', v: 3 }, { c: 'b', v: 3 }], price)).toBe('Average price is 3 for all 2 shown.');
    expect(lineOf(bars, [], price)).toBe(NO_ROWS);
    expect(lineOf(bars, [{ c: 'a', v: null }], price)).toBe(NO_ROWS);
  });
  it('says how a line over time went, and only its highest when the newest months say too little', () => {
    const r = [{ c: '2024-01-01', v: 10 }, { c: '2024-02-01 00:00:00', v: 30 }, { c: '2024-03-01', v: 20 }];
    expect(lineOf(months, r, { name: 'rows' })).toBe('Rows went from 10 in Jan 2024 to 20 in Mar 2024. It was highest in Feb 2024, at 30.');
    expect(lineOf(months, r.slice(0, 2), { name: 'rows' })).toBe('Rows went from 10 in Jan 2024 to 30 in Feb 2024.');
    expect(lineOf(months, r, { name: 'rows', matures: true })).toBe('Rows is highest in Feb 2024, at 30.');
  });
  it('says where the middle of a histogram is', () => {
    const h: ChartShape = { type: 'histogram', x: 'price', xLabel: 'price' };
    expect(lineOf(h, [{ n: 1200, lo: 1, hi: 40, mid: 12.5 }], { name: 'price' })).toBe('For half of the 1,200 rows shown, price is 12.5 or less. It runs from 1 to 40.');
    expect(lineOf(h, [{ n: 0, lo: null, hi: null, mid: null }], { name: 'price' })).toBe(NO_ROWS);
  });
  it('reads the rows of a table or a pinned answer', () => {
    expect(lineOfRows([{ region: 'North', avg_price: 4 }, { region: 'South', avg_price: 6 }], ['region', 'avg_price'])).toBe('Avg price is highest for South, at 6.');
    expect(lineOfRows([{ orders: 12 }], ['orders'])).toBe('Orders is 12 for the rows shown.');
    expect(lineOfRows([{ region: 'North' }], ['region'])).toBe(NO_LINE);
    expect(lineOfRows([], [])).toBe(NO_ROWS);
  });
  it('says for the dashboard how many rows these are, beside a headline number', () => {
    const kpi = { label: 'Average price', now: '9', all: '6' };
    expect(dashboardLine(300, 1000, kpi)).toBe('These 300 rows are 30% of all 1,000. Average price is 9, against 6 for all rows.');
    expect(dashboardLine(1, 1000)).toBe('This 1 row is less than 1% of all 1,000.');
    expect(dashboardLine(0, 1000, kpi)).toBe(NO_ROWS);
  });
});
