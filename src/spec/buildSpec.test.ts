import { describe, expect, it } from 'vitest';
import { chartWidth, columnsFor, labelMargin, rotates, shownCategories, sidewaysHeight } from './buildSpec';

describe('Chart sizes', () => {
  it('uses two columns only when two charts fit side by side', () => {
    expect(columnsFor(1000)).toBe(2);
    expect(columnsFor(600)).toBe(1);
  });

  it('draws a chart at its card width, so it is never scaled down', () => {
    expect(chartWidth(1000, 'half')).toBe(458);
    expect(chartWidth(1000, 'full')).toBe(966);
  });

  it('makes full and half the same in one column, where every chart already has a row', () => {
    expect(chartWidth(600, 'half')).toBe(chartWidth(600, 'full'));
  });

  it('gives long category labels room, within reason', () => {
    expect(labelMargin(undefined)).toBe(90);
    expect(labelMargin(5)).toBe(60);
    expect(labelMargin(26)).toBe(168);
    expect(labelMargin(80)).toBe(200);
  });

  it('draws the largest 25 of a crowded chart unless you chose a number or "all"', () => {
    expect(shownCategories({}, 151)).toBe(25);
    expect(shownCategories({}, 12)).toBeUndefined();
    expect(shownCategories({ topN: 10 }, 151)).toBe(10);
    expect(shownCategories({ topN: 0 }, 151)).toBeUndefined();
  });

  it('turns many long labels along the bottom, unless you chose otherwise', () => {
    expect(rotates({}, 25, 20)).toBe(true);
    expect(rotates({}, 5, 20)).toBe(false);
    expect(rotates({}, 25, 6)).toBe(false);
    expect(rotates({ labels: 'hide' }, 25, 20)).toBe(false);
    expect(rotates({ labels: 'rotate' }, 3, 3)).toBe(true);
  });

  it('gives sideways bars a line each, within limits', () => {
    expect(sidewaysHeight(25)).toBe(500);
    expect(sidewaysHeight(5)).toBe(220);
    expect(sidewaysHeight(100)).toBe(620);
  });
});

describe('Interactions stay on the chart', () => {
  it('puts each interactor right after the chart mark, with lines and notes after them', async () => {
    const { buildSpec } = await import('./buildSpec');
    const { genericPack } = await import('../domain/generic');
    const { emptyBrief, reduceBrief } = await import('../core/brief');
    const profile = { table: 'raw', fileName: 'm.csv', rows: 100, fingerprint: 'f', columns: [
      { name: 'Day', type: 'DATE', nullPct: 0, distinct: 90 }, { name: 'Amount', type: 'DOUBLE', nullPct: 0, distinct: 80 }, { name: 'Region', type: 'VARCHAR', nullPct: 0, distinct: 6 },
    ] };
    const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(profile) });
    const notes = [{ kind: 'highlight' as const, top: 1 }, { kind: 'callout' as const, category: 'North', text: 'Focus' }, { kind: 'line' as const, value: 'overall' as const, label: 'Average' }];
    const specs = [
      { mark: 'point' as const, y: { role: 'category' }, x: { measure: 'average', relative: 'average' as const }, notes },
      { mark: 'bar' as const, x: { role: 'category' }, y: { measure: 'average', relative: 'average' as const }, notes },
      { mark: 'bar' as const, y: { role: 'category' }, x: { measure: 'average' }, notes },
      { mark: 'line' as const, x: { field: 'period_month' }, y: { measure: 'total' }, notes: [notes[2]] },
    ];
    const tiles = specs.map((spec, i) => ({ id: `c${i}`, source: { kind: 'chart' as const }, patch: spec }));
    const { charts, failed } = buildSpec(genericPack, brief, tiles, 1000, { c0: { ranked: ['North'] }, c1: { ranked: ['North'] }, c2: { ranked: ['North'] } });
    expect(failed).toBeUndefined();
    const DATA_MARKS = ['barX', 'barY', 'dot', 'lineY', 'rectY'];
    for (const c of charts) {
      const plot = c.spec.plot as { mark?: string; select?: string }[];
      const first = plot.findIndex((m) => m.select);
      expect(DATA_MARKS).toContain(plot[first - 1].mark);
      expect(plot.slice(first).filter((m) => m.mark).every((m) => !DATA_MARKS.includes(m.mark!))).toBe(true);
    }
  });
});
