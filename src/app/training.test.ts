import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBrief } from '../core/brief';
import { emptyLayout } from '../core/layout';
import type { DatasetProfile } from '../core/types';
import type { SnapshotColumn, TrainSettings } from '../core/training';
import { fakeRunner, fakeStorage } from './fakeRunner';

const storage = fakeStorage();
vi.stubGlobal('sessionStorage', storage);
vi.stubGlobal('location', new URL('http://localhost/'));
const engine = vi.hoisted(() => ({ live: false }));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => engine.live, exportCsv: async () => new TextEncoder().encode('0,1,true\n') }));
const { cancelTraining, resumeTraining, startTraining } = await import('./training');
const { connectRunner, disconnectRunner, useRunner } = await import('./runner');
const { useApp } = await import('./store');

const columns: SnapshotColumn[] = [{ name: 'size', type: 'number' }, { name: 'won', type: 'yes_no' }];
const settings: TrainSettings = { target: 'won', features: ['size'], task: 'yes_no', algorithm: 'linear' };
const done = { state: 'completed', model_id: 'm1', result: { rows: { tested: 600 } } };
const job = () => useRunner.getState().job;
const ticks = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let runner: ReturnType<typeof fakeRunner>, state: () => unknown, file = 0;

beforeEach(async () => {
  vi.useFakeTimers();
  engine.live = false;
  state = () => ({ state: 'working', step: 'Training', n: 2, of: 5 });
  runner = fakeRunner({ train_model: () => ({ job_id: 'j1' }), get_job: () => state(), cancel_job: () => ({ state: 'cancelled' }) });
  vi.stubGlobal('fetch', runner.fetch);
  useApp.setState({ packId: 'generic', profile: { fingerprint: `file-${++file}`, columns: [] } as unknown as DatasetProfile, history: { present: { brief: emptyBrief(), layout: emptyLayout() }, past: [] } });
  await connectRunner('right');
});
afterEach(async () => {
  state = () => done;
  await ticks(1000);
  useRunner.setState({ job: undefined });
  disconnectRunner();
  storage.kept.clear();
  vi.useRealTimers();
});

describe('Training a model', () => {
  it('names the saved data and follows the job to its result', async () => {
    await startTraining(columns, settings);
    expect(runner.calls('train_model')[0].args).toMatchObject({ data: { kind: 'local' }, target: 'won', features: ['size'], train_on: null });
    expect(runner.snapshots()[0].path).toBe('/snapshots?keep=true');
    await ticks(0);
    expect(job()).toMatchObject({ state: 'working', step: 'Training', n: 2 });
    state = () => done;
    await ticks(600);
    expect(job()).toMatchObject({ id: 'j1', state: 'completed', model_id: 'm1' });
    expect(storage.kept.has('datapier.runner.job')).toBe(false);
  });

  it('saves the same data once, and again when the data or the columns change', async () => {
    const train = async (c = columns) => { state = () => done; await startTraining(c, settings); await ticks(600); };
    await train(); await train();
    expect(runner.snapshots()).toHaveLength(1);
    await train([columns[1]]);
    useApp.setState({ profile: { fingerprint: 'another file', columns: [] } as unknown as DatasetProfile });
    await train([columns[1]]);
    expect(runner.snapshots()).toHaveLength(3);
  });

  it('saves again when the copy was deleted', async () => {
    let first = true;
    state = () => done;
    await startTraining(columns, settings); await ticks(600);
    runner.tools.train_model = () => { if (first) { first = false; throw new Error('The runner doesn\'t have that data any more. It has to be saved again.'); } return { job_id: 'j2' }; };
    await startTraining(columns, settings); await ticks(600);
    expect(runner.snapshots()).toHaveLength(2);
    expect(job()).toMatchObject({ id: 'j2', state: 'completed' });
  });

  it('picks the job up again when the connection drops', async () => {
    await startTraining(columns, settings);
    runner.on = false;
    await ticks(5000);
    expect(job()).toMatchObject({ state: 'working', lost: true });
    runner.on = true; state = () => done;
    await ticks(1000);
    expect(job()).toMatchObject({ state: 'completed' });
  });

  it('gives up on a runner that stays away, and on a restarted one', async () => {
    await startTraining(columns, settings);
    runner.on = false;
    await ticks(62_000);
    expect(job()).toMatchObject({ state: 'failed', error: expect.stringContaining('stopped answering') });
    runner.on = true;
    await startTraining(columns, settings);
    runner.tools.get_job = () => { throw new Error('The runner doesn\'t know that job. It may have been restarted since.'); };
    await ticks(1000);
    expect(job()).toMatchObject({ state: 'failed', error: expect.stringContaining('Start it again') });
  });

  it('picks the job up after a reload', async () => {
    storage.setItem('datapier.runner.job', 'j7');
    resumeTraining();
    state = () => done;
    await ticks(1000);
    expect(runner.calls('get_job')[0].args).toEqual({ job_id: 'j7' });
    expect(job()).toMatchObject({ id: 'j7', state: 'completed' });
  });

  it('can be cancelled, and trains one at a time', async () => {
    await startTraining(columns, settings);
    await expect(startTraining(columns, settings)).rejects.toThrow('still training');
    await cancelTraining();
    await ticks(2000);
    expect(job()).toEqual({ id: 'j1', state: 'cancelled' });
  });

  it('says why when a setup is refused, and starts nothing', async () => {
    runner.tools.train_model = () => { throw new Error('won can\'t be an input as well.'); };
    await expect(startTraining(columns, settings)).rejects.toThrow('can\'t be an input');
    expect(job()).toBeUndefined();
  });

  it('is not possible on a Live dataset, and says why', async () => {
    engine.live = true;
    await expect(startTraining(columns, settings)).rejects.toThrow(/Live dataset yet.*ClickHouse/);
    expect(runner.snapshots()).toHaveLength(0);
  });
});
