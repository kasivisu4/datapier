// Training a model on the Brief's rows: save a snapshot once, start the job, and follow it, also after a reload.
import { ROW, snapshotSql, type DataRef, type Job, type SnapshotColumn, type TrainSettings } from '../core/training';
import { exportCsv, isLive } from '../engine/duckdb';
import { callRunner, saveSnapshot, useRunner } from './runner';
import { brief, pack, useApp } from './store';

const JOB_KEY = 'datapier.runner.job';
const LOOK_EVERY = 500;
/** Longer than a runner's restart or a laptop's short sleep. */
const GIVE_UP_AFTER = 60_000;

let saved: { key: string; ref: DataRef } | undefined;

/**
 * The Brief's rows with only these columns, saved beside the runner. The same data, Brief and columns are saved once.
 * The dashboard's filters don't apply: they are for looking, and a model would silently learn from part of the data.
 */
export async function snapshot(columns: SnapshotColumn[]): Promise<DataRef> {
  if (isLive()) throw new Error('A model can\'t be trained on a Live dataset yet: its rows stay in ClickHouse. Copy the rows into DataPier first.');
  const sql = snapshotSql(pack().compileSelect(brief()), columns);
  const key = JSON.stringify([useApp.getState().profile?.fingerprint, sql, useRunner.getState().folder]);
  if (saved?.key === key) return saved.ref;
  const ref = await saveSnapshot([{ name: ROW, type: 'whole' }, ...columns], await exportCsv(sql, 'Save the columns for the model runner'), true);
  saved = { key, ref };
  return ref;
}

/** Start training, and follow it in `useRunner().job`. */
export async function startTraining(columns: SnapshotColumn[], s: TrainSettings): Promise<void> {
  if (useRunner.getState().job?.state === 'working') throw new Error('Another model is still training. Wait for it, or cancel it.');
  const start = async () => callRunner<{ job_id: string }>('train_model', {
    data: await snapshot(columns), target: s.target, features: s.features, task: s.task, algorithm: s.algorithm, time_column: s.timeColumn ?? null, train_on: s.trainOn ?? null, horizon: s.horizon ?? null,
  });
  const { job_id } = await start().catch((e: Error) => {
    // The person may have deleted the copy since it was saved.
    if (!saved || !/doesn't have that data|has changed since/.test(e.message)) throw e;
    saved = undefined;
    return start();
  });
  sessionStorage.setItem(JOB_KEY, job_id);
  set({ id: job_id, state: 'working', step: 'Starting', n: 0, of: 5 });
  void follow(job_id);
}

const set = (job: Job | undefined) => useRunner.setState({ job });
const current = (id: string) => { const { job } = useRunner.getState(); return job?.id === id && job.state === 'working' ? job : undefined; };

async function follow(id: string) {
  let answered = Date.now();
  while (current(id)) {
    try {
      const job = await callRunner<Omit<Job, 'id'>>('get_job', { job_id: id });
      answered = Date.now();
      if (!current(id)) return;
      set({ ...job, id } as Job);
      if (job.state !== 'working') return sessionStorage.removeItem(JOB_KEY);
    } catch (e) {
      const job = current(id);
      if (!job) return;
      const error = e instanceof Error ? e.message : String(e);
      if (/doesn't know that job/.test(error)) return end(id, 'The model runner was restarted, so the training is gone. Start it again.');
      if (Date.now() - answered > GIVE_UP_AFTER) return end(id, 'The model runner stopped answering.');
      set({ ...job, lost: true });
    }
    await new Promise((r) => setTimeout(r, LOOK_EVERY));
  }
}

function end(id: string, error: string) {
  sessionStorage.removeItem(JOB_KEY);
  set({ id, state: 'failed', error });
}

/** After a reload: pick up the job that was running. */
export function resumeTraining() {
  const id = sessionStorage.getItem(JOB_KEY);
  if (!id || useRunner.getState().job) return;
  set({ id, state: 'working', step: 'Looking for it again', n: 0, of: 5 });
  void follow(id);
}

export async function cancelTraining() {
  const { job } = useRunner.getState();
  if (job?.state !== 'working') return;
  const state = await callRunner<Omit<Job, 'id'>>('cancel_job', { job_id: job.id });
  sessionStorage.removeItem(JOB_KEY);
  set({ ...state, id: job.id } as Job);
}
