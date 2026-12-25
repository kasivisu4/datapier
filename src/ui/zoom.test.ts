import { afterEach, describe, expect, it, vi } from 'vitest';
import { clausePoints } from '@uwdata/mosaic-core';
import { clearable, dropPicked, handOver, letGoOf, markPicked, type DrawnChart, type Picker } from './zoom';

// Charts.tsx also loads the database, which needs a browser.
const { dashboardFilter } = await vi.hoisted(async () => ({ dashboardFilter: (await import('@uwdata/mosaic-core')).Selection.crossfilter() }));
vi.mock('./Charts', () => ({ dashboardFilter }));

class Toggle implements Picker {
  value: unknown = null;
  reset?: () => void;
  mark: { plot: DrawnChart };
  fields: unknown[];
  constructor(plot: DrawnChart, fields: unknown[]) { this.mark = { plot }; this.fields = fields; }
}
const chart = (field: string) => {
  const plot = { marks: [], element: null as never, markSet: new Set([{}]) } as DrawnChart;
  const picker = new Toggle(plot, [field]);
  plot.interactors = [picker];
  clearable(plot);
  return { plot, picker };
};
const pick = ({ plot, picker }: ReturnType<typeof chart>, value: string) => {
  picker.value = [[value]];
  dashboardFilter.update(clausePoints(picker.fields as never, [[value]], { source: picker as never, clients: plot.markSet as never }));
};
afterEach(() => { dashboardFilter.reset(); });

describe('a selection on a chart that is drawn again', () => {
  it('moves to the new drawing, which is not filtered by it', () => {
    const old = chart('grade'), made = chart('grade');
    pick(old, 'C');
    expect(handOver(old.plot, made.plot)).toBe(true);
    expect(made.picker.value).toEqual([['C']]);
    const [mark] = made.plot.markSet!;
    expect(dashboardFilter.clauses).toHaveLength(1);
    expect(dashboardFilter.skip(mark as never, dashboardFilter.clauses[0])).toBe(true);
    // Another bar replaces it, and does not add to it.
    pick(made, 'D');
    expect(dashboardFilter.clauses.map((c) => c.value)).toEqual([[['D']]]);
  });
  it('stays where it was when the new drawing selects something else', () => {
    const old = chart('grade'), made = chart('state');
    pick(old, 'C');
    expect(handOver(old.plot, made.plot)).toBe(false);
    expect(made.picker.value).toBeNull();
  });
  it('is not handed over once it was let go', () => {
    const old = chart('grade'), made = chart('grade');
    pick(old, 'C');
    dropPicked(old.plot);
    expect(old.picker.value).toBeNull();
    expect(handOver(old.plot, made.plot)).toBe(false);
    expect(dashboardFilter.clauses).toHaveLength(0);
  });
  it.each([['the same thing', 'grade'], ['something else', 'state']])('can be let go of after the chart was drawn again to select %s', (_, field) => {
    const old = chart('grade'), made = chart(field);
    pick(old, 'C');
    const letGo = letGoOf(old.plot);
    handOver(old.plot, made.plot);
    letGo();
    expect(dashboardFilter.clauses).toHaveLength(0);
    expect(made.picker.value).toBeNull();
  });
  it('is forgotten by the chart when it is cleared, so the same bar can be clicked again', () => {
    const c = chart('grade');
    pick(c, 'C');
    dashboardFilter.reset();
    expect(c.picker.value).toBeNull();
  });
});

describe('what someone clicked', () => {
  const drawn = (rows: unknown[]) => {
    const made = chart('grade');
    const bars = rows.map((_, i) => { const at = new Map<string, string>(); return { __data__: [i], at, setAttribute: (k: string, v: string) => at.set(k, v), removeAttribute: (k: string) => at.delete(k) }; });
    Object.assign(made.picker, { as: ['g'] });
    Object.assign(made.picker.mark, { index: 0, data: { columns: { g: rows } } });
    made.plot.element = { querySelectorAll: (q: string) => (q === '[data-picked]' ? bars.filter((b) => b.at.has('data-picked')) : bars) } as never;
    return { ...made, picks: () => { markPicked(made.plot); return bars.map((b) => b.at.get('data-picked')); } };
  };
  it('stands out from the bars beside it, until it is let go', () => {
    const c = drawn(['A', 'B', 'C']);
    expect(c.picks()).toEqual([undefined, undefined, undefined]);
    pick(c, 'B');
    expect(c.picks()).toEqual(['no', 'yes', 'no']);
    dropPicked(c.plot);
    expect(c.picks()).toEqual([undefined, undefined, undefined]);
  });
  it('is found among dates, and never on a chart that was only filtered', () => {
    const c = drawn([new Date(0), new Date(1)]), other = drawn(['A', 'B']);
    dashboardFilter.update(clausePoints(c.picker.fields as never, [[new Date(1)]] as never, { source: c.picker as never, clients: c.plot.markSet as never }));
    expect(c.picks()).toEqual(['no', 'yes']);
    expect(other.picks()).toEqual([undefined, undefined]);
  });
});
