import { describe, expect, it } from 'vitest';
import { factsQuery, LIMITS, parseFacts, suggest, type TileFacts } from './tileFacts';
import type { CatalogChart } from './pack';

const ranked: CatalogChart = { type: 'ranked-bars', y: 'notability', x: 'count(*)', xLabel: 'Rows' };
const bars: CatalogChart = { type: 'bar-by-category', x: 'notability', y: 'avg("hw")', yLabel: 'Avg' };
const hist: CatalogChart = { type: 'histogram', x: 'hw', xLabel: 'hw' };
const line: CatalogChart = { type: 'line-over-time', x: 'period_month', y: 'count(*)', yLabel: 'Rows' };

const cat = (over: Partial<Extract<TileFacts, { kind: 'category' }>> = {}): TileFacts => ({
  kind: 'category', categories: 5, longestLabel: 4, multiValueShare: 0, separator: null, example: null, skew: 2, ...over,
});

describe('Tile facts', () => {
  it('measures the category column of either bar chart, quoted', () => {
    expect(factsQuery(ranked, 'data')).toContain('CAST("notability" AS VARCHAR)');
    expect(factsQuery(bars, 'data')).toContain('avg("hw") AS v');
  });

  it('reads the separator most rows use, and the skew', () => {
    const f = parseFacts(ranked, { categories: 312, longest: 60, 'sep,': 0.71, 'sep;': 0, 'sep|': 0.01, example: 'Highly cited,SOTA', vmax: 1500, vmed: 3 });
    expect(f).toEqual({ kind: 'category', categories: 312, longestLabel: 60, multiValueShare: 0.71, separator: ',', example: 'Highly cited,SOTA', skew: 500 });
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

  it('suggests top N, log scale and splitting for a crowded, skewed, multi-value chart', () => {
    const s = suggest('ranked-bars', cat({ categories: 312, skew: 500, multiValueShare: 0.71, separator: ',', example: 'a,b' }), {});
    expect(s.map((x) => x.id)).toEqual(['splitValues', 'topN', 'logScale']);
    expect(s.find((x) => x.id === 'topN')?.patch).toEqual({ topN: LIMITS.topN });
    // Splitting changes counts and is not built: no patch to apply.
    expect(s.find((x) => x.id === 'splitValues')).toMatchObject({ effect: 'meaning' });
    expect(s.find((x) => x.id === 'splitValues')?.patch).toBeUndefined();
  });

  it('stops suggesting what is already done or dismissed', () => {
    const f = cat({ categories: 312, skew: 500 });
    expect(suggest('ranked-bars', f, { topN: 10, scale: 'log' })).toEqual([]);
    expect(suggest('ranked-bars', f, { dismissed: ['topN'] }).map((x) => x.id)).toEqual(['logScale']);
  });

  it('rotates long labels only on charts with labels along the bottom', () => {
    const f = cat({ categories: 12, longestLabel: 20 });
    expect(suggest('bar-by-category', f, {}).map((x) => x.id)).toEqual(['rotateLabels']);
    expect(suggest('ranked-bars', f, {})).toEqual([]);
    expect(suggest('bar-by-category', f, { topN: 5 })).toEqual([]);
  });

  it('suggests a log scale when one histogram bar holds almost every row', () => {
    expect(suggest('histogram', { kind: 'distribution', firstBinShare: 0.95 }, {}).map((x) => x.id)).toEqual(['logScale']);
    expect(suggest('histogram', { kind: 'distribution', firstBinShare: 0.3 }, {})).toEqual([]);
  });

  it('measures a histogram and a timeline', () => {
    expect(factsQuery(hist, 'data')).toContain('first_bin');
    expect(factsQuery(line, 'data')).toContain('quantile_disc("period_month", 0.05)');
  });
});
