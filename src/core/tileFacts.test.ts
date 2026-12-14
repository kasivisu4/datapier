import { describe, expect, it } from 'vitest';
import { factsQuery, parseFacts, suggest, type TileFacts } from './tileFacts';
import type { ChartShape } from './chartShape';

const ranked: ChartShape = { type: 'ranked-bars', y: 'notability', x: 'count(*)', xLabel: 'Rows' };
const bars: ChartShape = { type: 'bar-by-category', x: 'notability', y: 'avg("hw")', yLabel: 'Avg' };
const hist: ChartShape = { type: 'histogram', x: 'hw', xLabel: 'hw' };
const line: ChartShape = { type: 'line-over-time', x: 'period_month', y: 'count(*)', yLabel: 'Rows' };

const cat = (over: Partial<Extract<TileFacts, { kind: 'category' }>> = {}): TileFacts => ({
  kind: 'category', categories: 5, longestLabel: 4, multiValueShare: 0, separator: null, example: null, skew: 2, max: 10, min: 1, ...over,
});

describe('Tile facts', () => {
  it('measures the category column of either bar chart, quoted', () => {
    expect(factsQuery(ranked, 'data')).toContain('CAST("notability" AS VARCHAR)');
    expect(factsQuery(bars, 'data')).toContain('avg("hw") AS v');
  });

  it('reads the separator most rows use, and the skew', () => {
    const f = parseFacts(ranked, { categories: 312, longest: 60, 'sep,': 0.71, 'sep;': 0, 'sep|': 0.01, example: 'Highly cited,SOTA', vmin: 1, vmax: 1500, vmed: 3 });
    expect(f).toMatchObject({ kind: 'category', categories: 312, longestLabel: 60, multiValueShare: 0.71, separator: ',', example: 'Highly cited,SOTA', skew: 500, max: 1500, min: 1 });
  });

  it('finds where dates get dense', () => {
    expect(parseFacts(line, { lo: '1950-01-01', hi: '2025-01-01', p5: '2012-01-01' })).toMatchObject({ denseFrom: '2012-01-01' });
    expect(parseFacts(line, { lo: '2020-01-01', hi: '2025-01-01', p5: '2020-03-01' })).toMatchObject({ denseFrom: null });
  });
});

describe('Suggestions', () => {
  it('suggests nothing for a readable chart', () => {
    expect(suggest('ranked-bars', cat(), {})).toEqual([]);
  });

  it('suggests a log scale and flags multi-value categories; crowding is left to the drawing defaults', () => {
    const s = suggest('ranked-bars', cat({ categories: 312, skew: 500, multiValueShare: 0.71, separator: ',', example: 'a,b' }), {});
    expect(s.map((x) => x.id)).toEqual(['splitValues', 'logScale']);
    expect(s.find((x) => x.id === 'logScale')?.patch).toEqual({ scales: { value: { type: 'log' } } });
    // Splitting changes counts and is not built: no patch to apply.
    expect(s.find((x) => x.id === 'splitValues')).toMatchObject({ effect: 'meaning' });
    expect(s.find((x) => x.id === 'splitValues')?.patch).toBeUndefined();
  });

  it('stops suggesting what is already done or dismissed', () => {
    const f = cat({ categories: 312, skew: 500, multiValueShare: 0.71, separator: ',' });
    expect(suggest('ranked-bars', f, { scale: 'log', dismissed: ['splitValues'] })).toEqual([]);
    expect(suggest('ranked-bars', f, { dismissed: ['splitValues'] }).map((x) => x.id)).toEqual(['logScale']);
  });

  it('suggests a log scale when one histogram bar holds almost every row', () => {
    expect(suggest('histogram', { kind: 'distribution', firstBinShare: 0.95, rows: 100, max: 10 }, {}).map((x) => x.id)).toEqual(['logScale']);
    expect(suggest('histogram', { kind: 'distribution', firstBinShare: 0.3, rows: 100, max: 10 }, {})).toEqual([]);
  });

  it('measures a histogram and a timeline', () => {
    expect(factsQuery(hist, 'data')).toContain('first_bin');
    expect(factsQuery(line, 'data')).toContain('quantile_disc("period_month", 0.05)');
  });
});
