import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
import { emptyLayout } from '../core/layout';
import type { DatasetProfile } from '../core/types';
import { packById } from '../domain';
import { fakeStorage } from './fakeRunner';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
const db = vi.hoisted(() => ({ counted: [] as string[] }));
vi.mock('../engine/duckdb', async (real) => ({
  ...(await real<object>()),
  addFilteredView: async () => {},
  query: async (sql: string) => {
    if (!/^SELECT count\(\*\) AS n FROM/.test(sql)) return [];
    db.counted.push(sql);
    return [{ n: sql.includes('WHERE') ? 120 : 1000 }];
  },
}));
const { useApp, editLayout } = await import('./store');

const column = (name: string, type: string, distinct: number) => ({ name, type, nullPct: 0, distinct, top: [{ value: 'a', n: 5 }, { value: 'b', n: 3 }] });
const profile: DatasetProfile = {
  table: 'raw', fileName: 'loans.csv', rows: 1000, fingerprint: 'one',
  columns: [column('loan_id', 'VARCHAR', 1000), { ...column('issue_date', 'DATE', 300), min: '2023-01-01', max: '2025-10-12' }, column('loan_amount', 'BIGINT', 400), column('term_months', 'BIGINT', 2), column('loan_status', 'VARCHAR', 4), column('grade', 'VARCHAR', 7)],
};
const lending = packById('lending');

beforeEach(() => {
  db.counted = [];
  useApp.setState({ packId: 'lending', profile, tileRows: {}, history: { present: { brief: reduceBrief(emptyBrief(), { type: 'draft', fields: lending.draftFields(profile) }), layout: emptyLayout() }, past: [] } });
});

describe('The rows a chart says it reads', () => {
  it('counts what a chart\'s own filter keeps, for the line under its title', async () => {
    await editLayout({ type: 'add', tile: { id: 'g', source: { kind: 'brief', chartId: 'rate_by_grade' }, patch: { filter: [{ field: 'term_months', keep: ['60'] }] } } } as never);
    expect(useApp.getState().tileRows).toEqual({ g: 120 });
    expect(db.counted.some((sql) => sql.includes('"term_months"') && sql.includes("'60'"))).toBe(true);
  });

  it('counts nothing for a chart with no filter of its own, which reads every row the others do', async () => {
    await editLayout({ type: 'add', tile: { id: 'g', source: { kind: 'brief', chartId: 'rate_by_grade' }, patch: {} } } as never);
    expect(useApp.getState().tileRows).toEqual({});
  });

  it('forgets the count once the chart\'s filter is taken off', async () => {
    await editLayout({ type: 'add', tile: { id: 'g', source: { kind: 'brief', chartId: 'rate_by_grade' }, patch: { filter: [{ field: 'term_months', keep: ['60'] }] } } } as never);
    expect(useApp.getState().tileRows).toEqual({ g: 120 });
    await editLayout({ type: 'reset', tile: 'g' } as never);
    expect(useApp.getState().tileRows).toEqual({});
  });
});
