import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
import { emptyLayout } from '../core/layout';
import type { DatasetProfile } from '../core/types';
import { packById } from '../domain';
import { fakeRunner, fakeStorage } from './fakeRunner';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
const db = vi.hoisted(() => ({ live: false, leaks: [] as string[], usable: 1000, yes: 100, asked: 0 }));
vi.mock('../engine/duckdb', async (real) => ({
  ...(await real<object>()), isLive: () => db.live, exportCsv: async () => new Uint8Array(),
  query: async (sql: string) => { db.asked++; return sql.startsWith('WITH sampled') ? db.leaks.map((name) => ({ name, score: 0.99 })) : [{ all: db.usable + 50, too_new: 50, usable: db.usable, yes: db.yes }]; },
}));
const { runById } = await import('../tools');
const { forModel } = await import('../llm/run');
const { useSetup, aboutThisFile, outOfDate } = await import('./setup');
const { connectRunner, disconnectRunner, useRunner } = await import('./runner');
const { useApp } = await import('./store');

const column = (name: string, type: string, distinct: number) => ({ name, type, nullPct: 0, distinct, top: [{ value: 'a', n: 5 }, { value: 'b', n: 3 }] });
const profile: DatasetProfile = {
  table: 'raw', fileName: 'loans.csv', rows: 1050, fingerprint: 'one',
  columns: [column('loan_id', 'VARCHAR', 1050), { ...column('issue_date', 'DATE', 300), min: '2023-01-01', max: '2025-10-12' }, column('loan_amount', 'BIGINT', 400), column('loan_status', 'VARCHAR', 4), column('days_past_due', 'BIGINT', 60), column('grade', 'VARCHAR', 7), column('int_rate', 'DOUBLE', 200), column('addr_state', 'VARCHAR', 20)],
};
const lending = packById('lending');
let runner: ReturnType<typeof fakeRunner>;
const inputs = () => useSetup.getState().open?.setup.inputs;
const change = (event: object) => useApp.setState((s) => ({ history: { ...s.history, present: { ...s.history.present, brief: reduceBrief(s.history.present.brief, event as never) } } }));
const confirm = () => change({ type: 'confirm', id: 'default_def', by: 'user', fingerprint: '' });
type Said = { result: Record<string, unknown> };

beforeEach(async () => {
  Object.assign(db, { live: false, leaks: [], usable: 1000, yes: 100, asked: 0 });
  runner = fakeRunner({ train_model: () => ({ job_id: 'j1' }), get_job: () => ({ state: 'cancelled' }) });
  vi.stubGlobal('fetch', runner.fetch);
  useSetup.setState({ open: null, trained: null, error: '' });
  useRunner.setState({ job: undefined });
  useApp.setState({ packId: 'lending', profile: { ...profile, fingerprint: String(Math.random()) }, history: { present: { brief: reduceBrief(emptyBrief(), { type: 'draft', fields: lending.draftFields(profile) }), layout: emptyLayout() }, past: [] } });
  await connectRunner('right');
});

describe('Setting up a model', () => {
  it('an AI proposes it and nothing is trained or saved', async () => {
    const r = await runById('model.propose', { target: 'default' }, 'model') as Said;
    expect(r).toMatchObject({ ok: true, result: { opened: expect.stringContaining('Nothing is trained yet') } });
    expect(inputs()).toEqual(['loan_amount', 'grade', 'int_rate', 'loan_age']);
    expect(runner.sent.filter((s) => s.path !== '/hello')).toEqual([]);
  });
  it('tells the AI every count, also with many columns left out, and no values it may not see', async () => {
    db.leaks = ['int_rate', 'grade', 'loan_amount'];
    disconnectRunner();
    const { result } = await runById('model.propose', { target: 'default' }, 'model') as Said;
    const seen = forModel('model.propose', result, true);
    expect(seen).toContain('1000 rows to learn from, 100 of them in default');
    expect(seen).toContain('50 loans left out');
    expect(seen).not.toContain('(cut)');
    expect(forModel('model.propose', result, false)).not.toContain('1000 rows');
  });
  it('an AI can\'t start it', async () => {
    await runById('model.propose', { target: 'default' }, 'model');
    expect(await runById('model.start', {}, 'model')).toMatchObject({ ok: false, refused: true });
    expect(runner.calls('train_model')).toEqual([]);
  });
  it('columns that define the outcome are refused with the reason, whoever asks', async () => {
    const r = await runById('model.propose', { target: 'default', inputs: ['grade', 'days_past_due'] }, 'model') as Said;
    expect(r.result.not_used).toEqual({ days_past_due: 'This is how a default is defined.' });
    expect(inputs()).toEqual(['grade', 'loan_age']);
    await runById('model.propose', { target: 'default', inputs: ['grade', 'days_past_due'] }, 'user');
    expect(inputs()).toEqual(['grade', 'loan_age']);
  });
  it('a column that can stand in for who someone is stays out, until a person ticks it', async () => {
    const r = await runById('model.propose', { target: 'default', inputs: ['grade', 'addr_state'] }, 'model') as Said;
    expect(inputs()).toEqual(['grade', 'loan_age']);
    expect(r.result.not_used).toMatchObject({ addr_state: expect.stringContaining('who the borrower is') });
    await runById('model.propose', { target: 'default', inputs: ['grade', 'addr_state'] }, 'user');
    expect(inputs()).toEqual(['grade', 'addr_state', 'loan_age']);
  });
  it('waits for the person to confirm what counts as the outcome', async () => {
    const r = await runById('model.propose', { target: 'default' }, 'model') as Said;
    expect(r.result.confirm).toContain('counts as a default');
    expect(await runById('model.start', {}, 'user')).toMatchObject({ ok: false, error: expect.stringContaining('Confirm first') });
    expect(runner.calls('train_model')).toEqual([]);
    confirm();
    expect(await runById('model.start', {}, 'user')).toMatchObject({ ok: true });
  });
  it('a column that almost gives the answer away is left out, until a person ticks it', async () => {
    db.leaks = ['int_rate'];
    const r = await runById('model.propose', { target: 'default', inputs: ['grade', 'int_rate'] }, 'model') as Said;
    expect(inputs()).not.toContain('int_rate');
    expect(r.result.not_used).toMatchObject({ int_rate: expect.stringContaining('gives the answer away') });
    await runById('model.propose', { target: 'default', inputs: ['grade', 'int_rate'] }, 'user');
    expect(inputs()).toEqual(['grade', 'int_rate', 'loan_age']);
  });
  it('ticking a column asks the data nothing again', async () => {
    await runById('model.propose', { target: 'default' }, 'user');
    const { asked } = db;
    await runById('model.propose', { target: 'default', inputs: ['grade'] }, 'user');
    expect(db.asked).toBe(asked);
  });
  it('a person starts it, and what it was about is kept', async () => {
    confirm();
    await runById('model.propose', { target: 'default', inputs: ['grade'], months: 23 }, 'user');
    expect(await runById('model.start', {}, 'user')).toMatchObject({ ok: true });
    expect(runner.calls('train_model')[0].args).toMatchObject({ target: 'outcome', features: ['grade', 'loan_age'], time_column: 'row_date', train_on: 'old_enough', horizon: { input: 'loan_age', at: Math.log(24 * 30.4375) } });
    const { open, trained } = useSetup.getState();
    expect(open).toBeNull();
    expect(trained?.goal.label).toBe('which loans will be in default 24 months after being issued');
    expect(outOfDate(trained!)).toBe(false);
    change({ type: 'set', id: 'default_def', value: 'dpd60', by: 'user' });
    expect(outOfDate(trained!)).toBe(true);
    useApp.setState({ profile: { ...profile, fingerprint: 'another file' } });
    expect(aboutThisFile(trained)).toBe(false);
  });
  it('says why it can\'t start, and stays open', async () => {
    confirm();
    const why = async () => (await runById('model.start', {}, 'user') as { error: string }).error;
    await runById('model.propose', { target: 'default', inputs: [] }, 'user');
    expect(await why()).toContain('Tick at least one');
    await runById('model.propose', { target: 'default' }, 'user');
    disconnectRunner();
    expect(await why()).toContain('Connect the model runner');
    await connectRunner('right');
    runner.tools.train_model = () => { throw new Error('There are too few rows.'); };
    expect(await why()).toBe('There are too few rows.');
    expect(useSetup.getState()).toMatchObject({ error: 'There are too few rows.', starting: false, open: expect.anything() });
  });
  it('is refused on a Live dataset', async () => {
    db.live = true;
    expect(await runById('model.propose', { target: 'default' }, 'model')).toMatchObject({ ok: false, error: expect.stringContaining('Live dataset') });
  });
  it('a prediction is only reported from a finished training', async () => {
    expect((await runById('model.status', {}, 'model') as Said).result.state).toContain('No model has been trained');
    await runById('model.propose', { target: 'default' }, 'model');
    expect((await runById('model.status', {}, 'model') as Said).result.state).toContain('waits for the person');
  });
});
