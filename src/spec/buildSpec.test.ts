import { describe, expect, it } from 'vitest';
import { drawnCategories, labelMargin, rotates, shownCategories } from './buildSpec';

describe('Category labels', () => {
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

  it('counts the categories there are, not the ones asked for', () => {
    expect(drawnCategories({ topN: 25 }, 5)).toBe(5);
    expect(drawnCategories({ topN: 10 }, 151)).toBe(10);
    expect(drawnCategories({}, 151)).toBe(25);
    expect(drawnCategories({ topN: 0 }, 40)).toBe(40);
  });

  it('turns many long labels along the bottom, unless you chose otherwise', () => {
    expect(rotates({}, 25, 20)).toBe(true);
    expect(rotates({}, 5, 20)).toBe(false);
    expect(rotates({}, 25, 6)).toBe(false);
    expect(rotates({ labels: 'hide' }, 25, 20)).toBe(false);
    expect(rotates({ labels: 'rotate' }, 3, 3)).toBe(true);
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

describe('The dashboard is drawn as arranged', () => {
  const setup = async () => {
    const { buildSpec } = await import('./buildSpec');
    const { lendingPack } = await import('../domain/lending');
    const { emptyBrief, reduceBrief } = await import('../core/brief');
    const col = (name: string, type: string, distinct: number) => ({ name, type, nullPct: 0, distinct });
    const profile = { table: 'raw', fileName: 'loans.csv', rows: 1000, fingerprint: 'l', columns: [
      col('loan_id', 'VARCHAR', 1000), col('issue_date', 'DATE', 900), col('loan_amount', 'BIGINT', 800), col('int_rate', 'DOUBLE', 300),
      col('grade', 'VARCHAR', 7), col('addr_state', 'VARCHAR', 51), col('loan_status', 'VARCHAR', 5), col('days_past_due', 'BIGINT', 40),
    ] };
    const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: lendingPack.draftFields(profile) });
    const tile = (id: string, patch = {}) => ({ id, source: { kind: 'brief' as const, chartId: id }, patch });
    return { tile, build: (tiles: Parameters<typeof buildSpec>[2]) => buildSpec(lendingPack, brief, tiles, 1000, { lent_by_state: { categories: 20, longestLabel: 2 } }) };
  };
  type Mark = { mark?: string; text?: { sql: string }; stroke?: string };
  const marks = (c: { spec: Record<string, unknown> }) => c.spec.plot as Mark[];

  it('draws charts side by side in the same frame, whatever they are', async () => {
    const { tile, build } = await setup();
    const [states, hist] = build([tile('lent_by_state'), tile('int_rate_hist')]).charts.map((c) => c.spec);
    for (const k of ['height', 'marginTop', 'marginBottom', 'width']) expect(hist[k], k).toBe(states[k]);
  });

  it('gives SQL tiles and charts that fail a place too, and hidden ones none', async () => {
    const { tile, build } = await setup();
    const sql = { id: 'q', source: { kind: 'sql' as const, sql: 'SELECT 1' }, patch: {} };
    const out = build([tile('rate_by_grade'), sql, tile('int_rate_hist', { look: { hidden: true } }), tile('lent_by_state', { x: { field: 'a', aggregate: 'sum' }, y: { field: 'b', aggregate: 'sum' } })]);
    expect(out.failed).toHaveLength(1);
    expect(out.cells.map((c) => [c.id, c.box.x, c.box.w])).toEqual([['rate_by_grade', 0, 6], ['q', 6, 6], ['lent_by_state', 0, 12]]);
  });

  it('writes the average on its line, from the data, and draws zero instead for differences', async () => {
    const { tile, build } = await setup();
    const label = (id: string, patch = {}) => marks(build([tile(id, patch)]).charts[0]).find((m) => m.mark === 'text')?.text?.sql;
    expect(label('rate_by_grade')).toMatch(/^min\('┄ Average '\) .*'%'$/);
    expect(label('lent_by_state')).toContain('GROUP BY');
    expect(label('rate_by_grade', { notes: [{ kind: 'line', value: 'overall', label: 'All loans' }] })).toContain("'┄ All loans '");
    expect(label('int_rate_hist')).toBeUndefined();
    expect(label('rate_by_grade', { y: { measure: 'default_rate', relative: 'average' } })).toBeUndefined();
  });

  it('stacks every bar in the order of the legend', async () => {
    const { tile, build } = await setup();
    const bar = (patch: object) => marks(build([tile('lent_by_state', patch)]).charts[0])[0] as { orderby?: unknown };
    expect(bar({ color: { field: 'loan_status' } }).orderby).toBe('loan_status');
    expect(bar({}).orderby).toBeUndefined();
  });

  it('leaves the average off stacked bars unless asked', async () => {
    const { tile, build } = await setup();
    const color = { color: { field: 'loan_status' } };
    const has = (patch: object) => marks(build([tile('lent_by_state', patch)]).charts[0]).some((m) => m.mark === 'text');
    expect(has(color)).toBe(false);
    expect(has({ ...color, notes: [{ kind: 'line', value: 'overall', label: 'Average' }] })).toBe(true);
  });
});

describe('A histogram on a log scale', () => {
  const draw = async (min: number, max: number, on: 'value' | 'rows' = 'value') => {
    const { buildSpec } = await import('./buildSpec');
    const { genericPack } = await import('../domain/generic');
    const { emptyBrief, reduceBrief } = await import('../core/brief');
    const profile = { rowCount: 100, columns: [{ name: 'Compute', type: 'DOUBLE', nullPct: 0, distinct: 90 }] } as never;
    const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(profile) });
    const tile = { id: 'h', source: { kind: 'brief' as const, chartId: 'measure_hist' }, patch: { scales: { [on]: { type: 'log' as const } } } };
    return buildSpec(genericPack, brief, [tile], 1000, { h: { min, max, rows: 100 } }).charts[0].spec as Record<string, unknown> & { plot: { x: { step?: number }; y: unknown }[] };
  };

  it('spaces its bars by powers of ten when values span many, ending where the axis does', async () => {
    const spec = await draw(40, 5e26);
    expect(spec).toMatchObject({ xScale: 'log', xDomain: [10, 1e27], xTickFormat: '~e' });
    expect(spec.plot[0].x.step).toBe(1);
    expect(spec.yScale).toBeUndefined();
  });

  it('keeps to the data when values are close together, and has a place for zero', async () => {
    const close = await draw(5, 30);
    expect(close.xScale).toBe('log');
    const [lo, hi] = close.xDomain as number[];
    expect(lo).toBeLessThanOrEqual(5); expect(lo).toBeGreaterThan(4);
    expect(hi).toBeGreaterThanOrEqual(30); expect(hi).toBeLessThan(35);
    expect(await draw(0, 5e6)).toMatchObject({ xScale: 'symlog', xDomain: [0, 1e7] });
  });

  it('puts its rows on one when that is asked', async () => {
    const spec = await draw(5, 30, 'rows');
    expect(spec.xScale).toBeUndefined();
    expect(spec.yScale).toBe('symlog');
  });
});

describe('A range that leaves values out', () => {
  it('says so, and only then', async () => {
    const { buildSpec } = await import('./buildSpec');
    const { genericPack } = await import('../domain/generic');
    const { emptyBrief, reduceBrief } = await import('../core/brief');
    const profile = { rowCount: 100, columns: [{ name: 'Compute', type: 'DOUBLE', nullPct: 0, distinct: 90 }, { name: 'Kind', type: 'VARCHAR', nullPct: 0, distinct: 4 }] } as never;
    const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(profile) });
    const cut = (spec: object) => buildSpec(genericPack, brief, [{ id: 'a', source: { kind: 'chart' }, patch: spec }] as never, 1000, { a: { min: 2, max: 40, rows: 100 } }).charts[0].cutOff;
    const dots = { mark: 'point', y: { field: 'Kind' }, x: { field: 'Compute', aggregate: 'mean' } };
    expect(cut(dots)).toBeUndefined();
    expect(cut({ ...dots, scales: { value: { min: 5, max: 1000 } } })).toBe('Values below 5 are cut off.');
    expect(cut({ ...dots, scales: { value: { min: 5, max: 30 } } })).toBe('Values below 5 and above 30 are cut off.');
    expect(cut({ mark: 'histogram', x: { field: 'Compute' }, scales: { rows: { max: 1500 } } })).toBe('Bars with more than 1,500 rows are cut off there.');
  });
});

describe('A bar chart drawn as a list', () => {
  const setup = async () => {
    const { buildSpec } = await import('./buildSpec');
    const { genericPack } = await import('../domain/generic');
    const { emptyBrief, reduceBrief } = await import('../core/brief');
    const profile = { table: 'raw', fileName: 'm.csv', rows: 100, fingerprint: 'f', columns: [
      { name: 'Day', type: 'DATE', nullPct: 0, distinct: 90 }, { name: 'Amount', type: 'DOUBLE', nullPct: 0, distinct: 80 }, { name: 'Region', type: 'VARCHAR', nullPct: 0, distinct: 6 },
    ] };
    const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(profile) });
    const fields = { Day: { name: 'Day', type: 'time' as const }, Amount: { name: 'Amount', type: 'number' as const }, Region: { name: 'Region', type: 'category' as const, distinct: 6 } };
    return (spec: object, facts = {}) => buildSpec(genericPack, brief, [{ id: 'c', source: { kind: 'chart' as const }, patch: spec }], 1000, { c: facts }, fields);
  };

  it('says what the list asks for, and keeps its bars for the exported spec', async () => {
    const build = await setup();
    const { charts, failed } = build({ mark: 'bar', y: { role: 'category' }, x: { measure: 'total' }, look: { as: 'list' } }, { categories: 6 });
    expect(failed).toBeUndefined();
    expect(charts[0].list).toMatchObject({ key: '"Region"', value: 'sum("Amount")', label: 'Total Amount', total: true, sort: 'value' });
    expect(charts[0].list?.from).toMatch(/^".+"$/);
    expect((charts[0].spec.plot as { mark?: string }[])[0].mark).toBe('barX');
  });

  it('shows a count as a share, keeps dates in order, and keeps the chart\'s limit', async () => {
    const build = await setup();
    const rows = build({ mark: 'bar', x: { role: 'category' }, y: { measure: 'rows' }, look: { as: 'list' } }).charts[0].list;
    expect(rows).toMatchObject({ count: true, total: true });
    const months = build({ mark: 'bar', x: { field: 'Day', time: 'month' }, y: { measure: 'average' }, look: { as: 'list' } }).charts[0].list;
    expect(months).toMatchObject({ period: 'month', sort: 'label' });
    expect(months?.total).toBeUndefined();
    expect(build({ mark: 'bar', y: { role: 'category', top: 3 }, x: { measure: 'total' }, look: { as: 'list' } }).charts[0].list?.limit).toBe(3);
  });

  it('refuses a list it can\'t draw, and says what to change', async () => {
    const build = await setup();
    const error = (spec: object) => build(spec).failed?.[0].error;
    expect(error({ mark: 'line', x: { field: 'Day' }, y: { measure: 'total' }, look: { as: 'list' } })).toMatch(/Only a bar chart can be drawn as a list/);
    expect(error({ mark: 'bar', y: { role: 'category' }, x: { measure: 'total' }, color: { field: 'Region' }, look: { as: 'list' } })).toMatch(/can't have color groups/);
    expect(error({ mark: 'bar', y: { role: 'category' }, x: { measure: 'average', relative: 'average' }, look: { as: 'list' } })).toMatch(/Drop relative/);
    expect(build({ mark: 'bar', y: { role: 'category' }, x: { measure: 'total' } }).charts[0].list).toBeUndefined();
  });
});
