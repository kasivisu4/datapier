import { describe, expect, it } from 'vitest';
import { matchRules, type RuleTile } from './promptRules';

const tiles: RuleTile[] = [
  { id: 'month', title: 'Total hardware by month', options: ['scale', 'labels'], hidden: false },
  { id: 'rows', title: 'Rows by notability', options: ['scale', 'topN', 'labels'], hidden: false },
  { id: 'avg', title: 'Average hardware by notability', options: ['scale', 'topN', 'sort', 'labels'], hidden: false },
  { id: 'sql_1', title: 'My query', options: ['chart'], hidden: false },
];

describe('Prompt rules', () => {
  it('runs on the Tile the prompt was typed on', () => {
    expect(matchRules('top 10', tiles, 'rows')).toEqual({ kind: 'calls', calls: [{ tool: 'tile.topN', args: { tile: 'rows', n: 10 } }], understood: ['show the top 10'] });
  });

  it('handles several changes in one prompt', () => {
    const r = matchRules('Show only the top 15 and use a log scale please', tiles, 'avg');
    expect(r?.kind === 'calls' && r.calls.map((c) => c.tool)).toEqual(['tile.topN', 'tile.scale']);
  });

  it('finds the Tile from words in its title', () => {
    expect(matchRules('top 10 rows', tiles)).toMatchObject({ kind: 'calls', calls: [{ args: { tile: 'rows' } }] });
  });

  it('asks which Tile when several fit', () => {
    const r = matchRules('top 10 notability', tiles);
    expect(r?.kind).toBe('choose');
    expect(r?.kind === 'choose' && r.options.map((o) => o.tile)).toEqual(['rows', 'avg']);
  });

  it('only offers Tiles that can do it', () => {
    expect(matchRules('sort by value', tiles)).toMatchObject({ kind: 'calls', calls: [{ tool: 'tile.sort', args: { tile: 'avg', by: 'value' } }] });
    expect(matchRules('as a table', tiles)).toMatchObject({ kind: 'calls', calls: [{ args: { tile: 'sql_1', chart: 'table' } }] });
    expect(matchRules('top 10', tiles, 'month')).toMatchObject({ kind: 'none' });
  });

  it('leaves anything it cannot fully explain to the model', () => {
    expect(matchRules('which month had the most models?', tiles)).toBeNull();
    expect(matchRules('top 10 by revenue in 2020', tiles)).toBeNull();
    expect(matchRules('start the timeline in 2010', tiles)).toBeNull();
  });

  it('tells labels apart from tiles and categories', () => {
    expect(matchRules('show all labels', tiles, 'rows')).toMatchObject({ calls: [{ tool: 'tile.labels', args: { labels: 'auto' } }] });
    expect(matchRules('show all categories', tiles, 'rows')).toMatchObject({ calls: [{ tool: 'tile.topN', args: { tile: 'rows' } }] });
    expect(matchRules('hide labels', tiles, 'rows')).toMatchObject({ calls: [{ tool: 'tile.labels', args: { labels: 'hide' } }] });
    expect(matchRules('hide this', tiles, 'rows')).toMatchObject({ calls: [{ tool: 'tile.hide', args: { tile: 'rows', hidden: 'yes' } }] });
  });

  it('"fix it" with no chart named fixes the whole dashboard', () => {
    expect(matchRules('make it readable', tiles)).toEqual({ kind: 'calls', calls: [{ tool: 'tile.applySuggestions', args: {} }], understood: ['apply the suggested fixes'] });
  });
});

describe('Close values, without a model', () => {
  const bars: RuleTile[] = [{ id: 'rate', title: 'Average rate by region', options: ['scale', 'topN', 'labels', 'dots', 'relative'], hidden: false }];
  it('shows differences from the average', () => {
    expect(matchRules('show it as differences', bars, 'rate')).toMatchObject({ kind: 'calls', calls: [{ tool: 'tile.relative', args: { tile: 'rate', relative: 'average' } }] });
    expect(matchRules('vs average', bars)).toMatchObject({ kind: 'calls', calls: [{ tool: 'tile.relative' }] });
  });
  it('draws a chart as dots', () => {
    expect(matchRules('as a dot plot', bars, 'rate')).toMatchObject({ kind: 'calls', calls: [{ tool: 'tile.dots', args: { dots: 'yes' } }] });
  });
});
