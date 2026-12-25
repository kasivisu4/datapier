// The model setup on the dashboard: an AI or a person proposes it, and only a person starts it.
import { create } from 'zustand';
import { countSql, goalOf, inputsFor, leaksIn, leakSql, neverInputs, trainingOf, verdict, type Goal, type Setup, type SetupContext, type Trained as About } from '../core/setup';
import type { Job } from '../core/training';
import { isLive, query } from '../engine/duckdb';
import { useRunner } from './runner';
import { brief, openPanel, pack, useApp } from './store';
import { startTraining } from './training';

export interface SetupFacts { all: number; tooNew: number; usable: number; /** How many are a yes, for a yes/no. */ yes: number | null; leaks: string[] }

/** The training started last: kept over a reload, so its result can still say what it is about. */
interface Trained { setup: Setup; goal: About; file: string; meaning: string }

const TRAINED_KEY = 'datapier.training';
const remembered = (): Trained | null => { try { return JSON.parse(sessionStorage.getItem(TRAINED_KEY) ?? 'null'); } catch { return null; } };

export const useSetup = create<{ open: { setup: Setup; facts: SetupFacts; /** The data it was made for. */ file: string } | null; starting: boolean; error: string; trained: Trained | null }>(() => ({
  open: null, starting: false, error: '', trained: remembered(),
}));

export function setupContext(): SetupContext {
  const { profile } = useApp.getState();
  if (!profile) throw new Error('No data is open.');
  return { brief: brief(), pack: pack(), profile };
}

const fileNow = () => `${useApp.getState().packId}|${useApp.getState().profile?.fingerprint}`;
/** What the training rests on in the Brief: a change makes its result out of date. */
const meaningNow = () => pack().compileSelect(brief());
export const outOfDate = (t: Trained) => t.meaning !== meaningNow();
/** The setup on screen and the last training, when they are about the data that is open. */
export const aboutThisFile = (x: { file: string } | null) => !!x && x.file === fileNow();

let known: { key: string; facts: Promise<SetupFacts> } | undefined;

/** Counted once for the same data, Brief and target; ticking a column asks nothing new. */
function factsOf(goal: Goal, ctx: SetupContext): Promise<SetupFacts> {
  const select = ctx.pack.compileSelect(ctx.brief), count = countSql(select, goal, ctx);
  const key = `${fileNow()}\n${count}`;
  if (known?.key === key) return known.facts;
  const leak = leakSql(select, goal, ctx);
  const facts = Promise.all([query(count, 'Model setup: rows'), leak ? query(leak, 'Model setup: does an input give the answer away') : []]).then(([[r], scores]) => ({
    all: Number(r.all), tooNew: Number(r.too_new), usable: Number(r.usable), yes: r.yes == null ? null : Number(r.yes), leaks: leaksIn(scores),
  }));
  known = { key, facts };
  facts.catch(() => { if (known?.key === key) known = undefined; });
  return facts;
}

export interface Proposed { target: string; yes?: string; inputs?: string[]; algorithm?: Setup['algorithm']; months?: number }
let latest = 0;

/** Put a setup on the dashboard, or change the one there. Inputs left out means every column that fits. */
export async function proposeSetup(p: Proposed, by: Setup['by']) {
  if (isLive()) throw new Error('A model can\'t be trained on a Live dataset yet: its rows stay in ClickHouse. The person can copy the rows into this browser first.');
  if (by === 'model' && useRunner.getState().job?.state === 'working') throw new Error('A model is still training. Wait for it, or the person can cancel it.');
  const turn = ++latest, ctx = setupContext(), file = fileNow();
  const goal = goalOf(ctx, p.target, p.yes, p.months);
  if (!goal) throw new Error(`${p.target} can't be predicted: it needs to be a yes/no, a number, or have 20 categories or fewer.`);
  const months = goal.horizon?.months;
  const facts = await factsOf(goal, ctx);
  const offered = inputsFor(goal, ctx, facts.leaks), sure = offered.filter((x) => !x.doubt).map((x) => x.name);
  const asked = by === 'model' && !p.inputs?.length ? undefined : p.inputs;
  // A person may tick a doubtful column; an AI is told about it instead. What the pack adds is there for a reason.
  const inputs = !asked ? sure : offered.filter((x) => x.always || (asked.includes(x.name) && (by === 'user' || !x.doubt))).map((x) => x.name);
  if (turn !== latest || file !== fileNow()) return { changed: 'Something newer replaced this setup.' };
  const setup: Setup = { target: p.target, ...(goal.yes != null ? { yes: goal.yes } : {}), inputs, algorithm: p.algorithm ?? 'auto', ...(months ? { months } : {}), by };
  useSetup.setState({ open: { setup, facts, file }, error: '' });
  if (by === 'model') openPanel('dashboard');

  const refused = [...neverInputs(goal).map((x) => [x.column, x.why]), ...offered.filter((x) => x.doubt).map((x) => [x.name, x.doubt!])].filter(([c]) => !asked || asked.includes(c));
  return {
    opened: 'Setup shown. Nothing is trained yet: the person checks it and presses Start training.',
    ...(toConfirm(goal, ctx).length ? { confirm: `The person first has to confirm: ${toConfirm(goal, ctx).map((f) => f.label.toLowerCase()).join(', ')}.` } : {}),
    ...(goal.assumes ? { assumes: goal.assumes } : {}),
    ...(useRunner.getState().status === 'ok' ? {} : { first: 'No model runner is connected: the person connects it under Predictions in the menu.' }),
    inputs, ...(refused.length ? { not_used: Object.fromEntries(refused.slice(0, 5)) } : {}),
    rows: [`Predicts ${goal.label}`, `${facts.usable} rows to learn from${facts.yes == null ? '' : `, ${facts.yes} of them ${goal.outcome}`}`, ...(facts.tooNew ? [`${facts.tooNew} ${goal.enough!.what} left out: ${goal.enough!.why}`] : [])],
  };
}

export const closeSetup = () => { latest++; useSetup.setState({ open: null, error: '' }); };

/** The definitions a prediction rests on that nobody has confirmed. A model isn't trained on a guess. */
export const toConfirm = (goal: Goal, { brief: b }: SetupContext) => goal.uses.map((id) => b.fields[id]).filter((f) => f && f.status !== 'confirmed');

/** Why this setup can't start, or null. */
export function cantStart(setup: Setup, goal: Goal, ctx: SetupContext, facts: SetupFacts, connected: boolean): string | null {
  const open = toConfirm(goal, ctx);
  if (open.length) return `Confirm first: ${open[0].label.toLowerCase()}.`;
  if (!setup.inputs.some((x) => !goal.extra.some((e) => e.name === x))) return 'Tick at least one column.';
  if (facts.usable < 200) return `Only ${facts.usable.toLocaleString('en-US')} rows can be learned from. A model needs at least 200.`;
  if (facts.yes != null && Math.min(facts.yes, facts.usable - facts.yes) < 40) return 'There are too few rows of one kind to learn from.';
  return connected ? null : 'Connect the model runner first: open Settings, at the bottom left, and look for Predictions under AI agents.';
}

export async function startSetup(): Promise<void> {
  const { open, starting } = useSetup.getState();
  if (starting) return;
  if (!open || !aboutThisFile(open)) throw new Error('There is no setup to start.');
  const ctx = setupContext(), goal = goalOf(ctx, open.setup.target, open.setup.yes, open.setup.months);
  const problem = !goal ? 'This can\'t be predicted any more. Choose again.' : cantStart(open.setup, goal, ctx, open.facts, useRunner.getState().status === 'ok');
  if (problem) throw new Error(problem);
  useSetup.setState({ starting: true, error: '' });
  try {
    const { columns, settings } = trainingOf(open.setup, goal!, ctx);
    const trained: Trained = { setup: open.setup, goal: { label: goal!.label, outcome: goal!.outcome, task: goal!.task, assumes: goal!.assumes, what: goal!.enough?.what, months: goal!.horizon?.months }, file: open.file, meaning: meaningNow() };
    await startTraining(columns, settings);
    sessionStorage.setItem(TRAINED_KEY, JSON.stringify(trained));
    useSetup.setState({ open: null, trained });
  } catch (e) {
    useSetup.setState({ error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    useSetup.setState({ starting: false });
  }
}

/** Put the last training's result away, or open its setup again. */
export function dismissTraining() {
  if (useRunner.getState().job?.state !== 'working') useRunner.setState({ job: undefined });
}
export const backToSetup = async () => {
  const { trained } = useSetup.getState();
  if (!trained) return;
  await proposeSetup(trained.setup, 'user');
  dismissTraining();
};

/** Where the last training stands, for an AI to pass on. */
export function trainingStatus() {
  const { job } = useRunner.getState(), { open, trained } = useSetup.getState();
  if (!job || !aboutThisFile(trained)) return { state: aboutThisFile(open) ? 'A setup is open and waits for the person to press Start training.' : 'No model has been trained on this data.' };
  if (job.state === 'working') return { state: `Training, step ${job.n} of ${job.of}: ${job.step}. Don't wait for it: the person sees when it is done.` };
  if (job.state === 'completed') return { state: 'Trained', ...(outOfDate(trained!) ? { warning: 'Out of date: a definition changed after it was trained.' } : {}), rows: [`Predicts ${trained!.goal.label}`, ...Object.values(verdict(job.result, trained!.goal)).flat()] };
  return { state: (job as Job).state, ...(job.state === 'failed' ? { why: job.error } : {}) };
}
