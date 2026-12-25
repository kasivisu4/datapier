// What the first charts of a loans file say by themselves on the dashboard, with no model connected.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';
import { emptyBrief, reduceBrief } from '../core/brief';
import type { Tile } from '../core/layout';
import type { DatasetProfile } from '../core/types';
import { lendingPack } from './lending';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => false }));
const { tiles, useApp } = await import('../app/store');
const { planTakeaways, readTakeaways } = await import('../ui/takeaways');

const profile: DatasetProfile = {
  table: 'raw', fileName: 'loans.csv', rows: 100, fingerprint: 'x', columns: [
    { name: 'issue_date', type: 'DATE', nullPct: 0, distinct: 90, min: '2023-01-01', max: '2025-10-12' },
    { name: 'loan_amount', type: 'BIGINT', nullPct: 0, distinct: 80 }, { name: 'loan_status', type: 'VARCHAR', nullPct: 0, distinct: 5 },
    { name: 'days_past_due', type: 'BIGINT', nullPct: 0, distinct: 40 }, { name: 'addr_state', type: 'VARCHAR', nullPct: 0, distinct: 20 },
    { name: 'grade', type: 'VARCHAR', nullPct: 0, distinct: 5 }, { name: 'int_rate', type: 'DOUBLE', nullPct: 0, distinct: 90 },
  ],
};
const months = (...rates: number[]) => rates.map((v, i) => ({ c: `2025-0${i + 1}-01`, v }));
const falling = months(14, 12, 10, 8, 3, 2, 1, 0), level = months(100, 100, 100, 100, 100, 100, 100, 100);

/** The dashboard as it reads once each chart's query has come back with these rows. */
const read = (rows: Record<string, unknown>[], change: (t: Tile) => Tile = (t) => t) => {
  const list = tiles().map(change), plan = planTakeaways({ tiles: list, pack: lendingPack, kpis: [] });
  const lines = Object.fromEntries(plan.jobs.map((j) => [j.id, { text: j.say?.(rows), falls: j.falls?.(rows) }]));
  return { plan, ids: list.map((t) => t.id), shows: readTakeaways(plan, lines, list), waits: readTakeaways(plan, {}, list) };
};
const filtered = (shown: string) => useApp.setState({ views: { shown, tiles: {} } });
const mine = (t: Tile): Tile => ({ ...t, takeaway: { text: 'Mine' } });

beforeEach(() => {
  const start = useApp.getState();
  useApp.setState({
    packId: 'lending', profile, built: true, views: { shown: '', tiles: {} },
    history: { ...start.history, past: [], present: { ...start.history.present, brief: reduceBrief(emptyBrief(), { type: 'draft', fields: lendingPack.draftFields(profile) }) } },
  });
});

describe('The lines of charts nobody wrote about', () => {
  it('are there from the start for all four, and hold their room while they are on their way', () => {
    const { plan, ids, shows, waits } = read(falling);
    expect(ids).toHaveLength(4);
    expect(plan.jobs.map((j) => j.id)).toEqual(ids);
    expect(shows.of('rate_by_month')).toEqual({ text: 'Default rate is highest in Jan 2025, at 14%.', computed: true });
    expect(shows.of('rate_by_grade')?.text).toMatch(/^Default rate is highest for .*, at 14%, and lowest for .*, at 0%\.$/);
    for (const id of ids) { expect(waits.own(id)).toBe(true); expect(waits.of(id)).toBeUndefined(); expect(waits.note(id)).toBeUndefined(); }
  });
  it('are asked for again from the filtered rows, and from all of them once the filter clears', () => {
    const sqls = () => read(falling).plan.jobs.map((j) => j.sql);
    const all = sqls();
    filtered('loans_fabc');
    const some = sqls();
    for (const [i, sql] of some.entries()) { expect(sql).toContain('"loans_fabc"'); expect(sql).not.toBe(all[i]); }
    filtered('');
    expect(sqls()).toEqual(all);
  });
  it('give way to what a person wrote, which no filter changes', () => {
    for (const shown of ['', 'loans_fabc']) {
      filtered(shown);
      const { plan, ids, shows } = read(level, mine);
      for (const id of ids) { expect(shows.of(id)).toEqual({ text: 'Mine' }); expect(shows.own(id)).toBe(false); }
      // Whether to explain the newest months is all that is left to ask.
      expect(plan.jobs.map((j) => [j.id, !!j.say])).toEqual([['rate_by_month', false]]);
    }
  });
  it('are worked out again when only their words change', () => {
    const job = (patch: Tile['patch']) => read(falling, (t) => (t.id === 'rate_by_grade' ? { ...t, patch } : t)).plan.jobs.find((j) => j.id === 'rate_by_grade')!;
    const was = job({}), renamed = job({ y: { measure: 'default_rate', label: 'Loans gone bad' } });
    expect(renamed.sql).toBe(was.sql);
    expect(renamed.said).not.toBe(was.said);
    expect(renamed.say!(falling)).toMatch(/^Loans gone bad is highest/);
  });
  it('are not asked for before the data is ready, or for a hidden chart', () => {
    expect(read(falling, (t) => ({ ...t, patch: { ...t.patch, look: { hidden: true } } })).plan.jobs).toEqual([]);
    useApp.setState({ built: false });
    expect(read(falling).plan.jobs).toEqual([]);
  });
});

describe('The note about newer months', () => {
  it('shows only while those are lower, whoever wrote the takeaway', () => {
    for (const change of [undefined, mine]) {
      expect(read(falling, change).shows.note('rate_by_month')).toMatch(/less time to default/);
      expect(read(level, change).shows.note('rate_by_month')).toBeUndefined();
      expect(read(falling, change).shows.note('rate_by_grade')).toBeUndefined();
    }
    expect(read(level).shows.of('rate_by_month')?.text).toBe('Default rate is 100% in all 8 shown.');
  });
});
