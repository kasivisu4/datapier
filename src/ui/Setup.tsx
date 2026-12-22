// The model setup over the dashboard, and the strip that follows its training.
import { useEffect, useRef, type ReactNode } from 'react';
import { aboutThisFile, backToSetup, cantStart, closeSetup, dismissTraining, outOfDate, setupContext, toConfirm, useSetup, type Proposed } from '../app/setup';
import { goalOf, goalsOf, inputsFor, neverInputs, verdict, type InputChoice, type Setup } from '../core/setup';
import { cancelTraining } from '../app/training';
import { useRunner } from '../app/runner';
import { confirmField, useApp } from '../app/store';
import type { Group } from '../core/training';
import { run } from '../tools';
import { Button, cx } from './primitives';

const count = (n: number) => n.toLocaleString('en-US');
const select = 'h-7 cursor-pointer rounded-md border border-line bg-panel px-1.5 text-[13px] text-ink';

export function SetupCard() {
  const { open, starting, error } = useSetup();
  const connected = useRunner((s) => s.status === 'ok');
  const busy = useRunner((s) => s.job?.state === 'working');
  const brief = useApp((s) => s.history.present.brief);
  // Drawn again when the file or the pack changes: the setup may be about another one.
  useApp((s) => s.profile);
  useApp((s) => s.packId);
  const card = useRef<HTMLElement>(null);
  const shown = !!open && aboutThisFile(open);
  const setup = shown ? open.setup : undefined;

  // The counts and what an input gives away follow the Brief's definitions.
  const drawnFor = useRef(brief);
  useEffect(() => {
    if (setup && drawnFor.current !== brief) void propose(setup, {});
    drawnFor.current = brief;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brief]);
  // Someone who opened it goes to it; an AI's doesn't take the keyboard away from what they are typing.
  useEffect(() => { if (shown && open.setup.by === 'user') card.current?.focus(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [shown]);

  if (!shown || !setup) return null;
  const ctx = setupContext(), goal = goalOf(ctx, setup.target, setup.yes, setup.months);
  if (!goal) return null;
  const { facts } = open;
  const inputs = inputsFor(goal, ctx, facts.leaks), never = neverInputs(goal);
  const unsettled = toConfirm(goal, ctx);
  const problem = busy ? 'Another model is still training.' : cantStart(setup, goal, ctx, facts, connected);
  const tested = Math.floor(facts.usable * 0.2), what = goal.enough?.what ?? 'rows';

  return (
    <section
      ref={card} tabIndex={-1} aria-labelledby="setup-title" onKeyDown={(e) => { if (e.key === 'Escape') closeSetup(); }}
      className="absolute inset-x-4 top-4 z-[5] mx-auto flex max-h-[calc(100%-7.5rem)] max-w-[600px] flex-col rounded-xl border border-line bg-panel shadow-xl outline-none"
    >
      <header className="border-b border-line px-4 pb-3 pt-4">
        <div className="flex items-center gap-2">
          <h2 id="setup-title" className="min-w-0 truncate text-[15px] font-semibold">Predict {goal.label}</h2>
        </div>
        <p className="mt-0.5 text-[12px] text-ink-2">{setup.by === 'model' ? 'Proposed by the AI. ' : ''}Check it, then start. Only you can start the training.</p>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-[13px] leading-5">
        <Part title="Predict">
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="What to predict" className={cx(select, goal.values ? 'max-w-72' : 'max-w-full')} value={setup.target} onChange={(e) => void propose(setup, { target: e.target.value, yes: undefined, inputs: undefined, months: undefined })}>
              {goalsOf(ctx).map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
            </select>
            {goal.values && <>is <select aria-label="The value to predict" className={cx(select, 'max-w-48')} value={goal.yes} onChange={(e) => void propose(setup, { yes: e.target.value })}>{goal.values.map((v) => <option key={v}>{v}</option>)}</select></>}
          </div>
          {goal.horizon && (
            <p className="mt-1.5">
              <select aria-label="How many months after" className={select} value={goal.horizon.months} onChange={(e) => void propose(setup, { months: Number(e.target.value) })}>{goal.horizon.choices.map((m) => <option key={m} value={m}>{m} months</option>)}</select>{' '}{goal.horizon.after}
            </p>
          )}
          <p className="mt-1.5 text-[12px] text-ink-2">{goal.means}</p>
          {goal.assumes && <p className="mt-1 text-[12px] text-ink-2">{goal.assumes}</p>}
          {unsettled.map((x) => (
            <div key={x.id} className="mt-2 flex items-center gap-3 rounded-lg bg-warn-soft px-2.5 py-2 text-[12px]">
              <p className="min-w-0 flex-1"><b className="font-medium">{x.label}: {(x.options.find((o) => o.id === x.value)?.label ?? x.value ?? '').toLowerCase()}.</b> This was assumed. Is it right? You can change it in the Brief.</p>
              <Button size="sm" onClick={() => void confirmField(x.id)}>Yes, confirm</Button>
            </div>
          ))}
        </Part>

        <Part title="Use these columns" hint="Tick only what is known beforehand.">
          <ul className="grid gap-x-4 sm:grid-cols-2">{inputs.filter((x) => !x.doubt).map((x) => <Input key={x.name} input={x} setup={setup} />)}</ul>
        </Part>
        {(never.length > 0 || inputs.some((x) => x.doubt)) && (
          <Part title="Left out">
            <ul>
              {inputs.filter((x) => x.doubt).map((x) => <Input key={x.name} input={x} setup={setup} />)}
              {never.map((x) => <li key={x.column} className="py-0.5 text-[12px] text-ink-2"><Name>{x.column}</Name> {x.why}</li>)}
            </ul>
          </Part>
        )}

        <Part title="Rows">
          <p className="text-[12px] text-ink-2">
            {goal.horizon
              ? `Learns from ${what} of every age and keeps every fifth month out to test on, about ${count(tested)} of ${count(facts.usable)} ${what}.`
              : `Trains on about ${count(facts.usable - tested)} rows and tests on ${goal.time ? `the newest ${count(tested)}` : `${count(tested)} others`}, which it never sees while learning.`}
            {facts.yes != null && facts.usable > 0 && ` ${(facts.yes / facts.usable * 100).toFixed(1)}% of all ${count(facts.usable)} are ${goal.outcome}${goal.horizon ? ' so far' : ''}.`}
            {facts.tooNew > 0 && ` ${count(facts.tooNew)} ${what} are left out: ${goal.enough!.why}.`}
            {' '}Dashboard filters don't apply.
          </p>
        </Part>

        <Part title="Model">
          <div role="radiogroup" aria-label="Model" className="space-y-1.5">
            {([['auto', 'Automatic', 'AutoGluon trains several kinds of model and mixes the best. The mix is used only if it is clearly better than the simple model. Usually under a minute.'], ['linear', 'Simple', `${goal.task === 'yes_no' ? 'Logistic' : 'Linear'} regression. One model, and the easier one to explain.`]] as const).map(([id, name, about]) => (
              <label key={id} className={cx('flex cursor-pointer items-baseline gap-2 rounded-lg border px-2 py-1.5', setup.algorithm === id ? 'border-ink' : 'border-line')}>
                <input type="radio" name="algorithm" className="accent-[var(--color-accent)]" checked={setup.algorithm === id} onChange={() => void propose(setup, { algorithm: id })} />
                <span><b className="font-medium">{name}</b> <span className="text-[12px] text-ink-2">{about}</span></span>
              </label>
            ))}
          </div>
        </Part>
      </div>

      <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
        <p id="setup-problem" role={error ? 'alert' : undefined} className={cx('min-w-0 flex-1 text-[12px]', error ? 'text-bad' : 'text-muted')}>{error || problem || 'Saves a copy of the ticked columns on this computer.'}</p>
        <Button variant="ghost" onClick={closeSetup}>Cancel</Button>
        <Button variant="primary" disabled={!!problem || starting} aria-describedby="setup-problem" onClick={() => void run('model.start', {})}>{starting ? 'Starting…' : 'Start training'}</Button>
      </footer>
    </section>
  );
}

/** Every change goes through the Tool an AI uses, so both are held to the same rules. */
const propose = ({ by: _, ...setup }: Setup, change: Partial<Proposed>) => {
  const next = Object.entries({ ...setup, ...change }).filter(([, v]) => v !== undefined);
  return run('model.propose', Object.fromEntries(next) as unknown as Proposed);
};

function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <div><h3 className="mb-1 text-[13px] font-semibold">{title}{hint && <span className="ml-2 text-[12px] font-normal text-muted">{hint}</span>}</h3>{children}</div>;
}

const Name = ({ children }: { children: ReactNode }) => <code className="font-mono text-[12px] text-ink">{children}</code>;

function Input({ input, setup }: { input: InputChoice; setup: Setup }) {
  const ticked = !!input.always || setup.inputs.includes(input.name);
  return (
    <li>
      <label className="flex min-h-7 cursor-pointer items-center gap-2 text-[12px] text-ink-2">
        <input
          type="checkbox" className="shrink-0 accent-[var(--color-accent)]" checked={ticked} disabled={input.always} title={input.always ? 'Always used' : undefined}
          onChange={() => void propose(setup, { inputs: ticked ? setup.inputs.filter((x) => x !== input.name) : [...setup.inputs, input.name] })}
        />
        <span className="min-w-0"><Name>{input.name}</Name>{(input.doubt ?? input.label) && <span className={cx('ml-1.5', input.doubt && ticked && 'text-warn')}>{input.doubt ?? input.label}</span>}</span>
      </label>
    </li>
  );
}

/** Under the header: the training that runs, and how it ended. Charts and the prompt keep working meanwhile. */
export function TrainingStrip() {
  const job = useRunner((s) => s.job);
  const trained = useSetup((s) => s.trained);
  useApp((s) => s.profile);
  useApp((s) => s.packId);
  useApp((s) => s.history.present.brief);
  if (!job || !trained || !aboutThisFile(trained)) return null;
  const again = <Button size="sm" onClick={() => void backToSetup()}>Back to setup</Button>;
  const close = <Button size="sm" variant="ghost" onClick={dismissTraining}>Close</Button>;
  if (job.state === 'working') {
    return (
      <Strip right={<Button size="sm" onClick={() => void cancelTraining().catch(() => {})}>Cancel</Button>}>
        <p role="status"><b className="font-semibold">Training</b> · {trained.goal.label}<span className="ml-3 text-ink-2">{job.lost ? 'The model runner doesn\'t answer just now. Trying again.' : job.n ? `Step ${job.n} of ${job.of} · ${job.step}` : `${job.step}…`}</span></p>
        <span aria-hidden className="h-1 w-30 shrink-0 overflow-hidden rounded-sm bg-wash"><span className="block h-full bg-ink transition-[width]" style={{ width: `${job.n / job.of * 100}%` }} /></span>
      </Strip>
    );
  }
  if (job.state === 'failed') return <Strip right={<>{again}{close}</>}><p role="alert" className="text-bad">Training failed. {job.error} No model was saved.</p></Strip>;
  if (job.state === 'cancelled') return <Strip right={<>{again}{close}</>}><p role="status">Training stopped. No model was saved.</p></Strip>;
  const { headline, details } = verdict(job.result, trained.goal), groups = job.result.near?.groups ?? job.result.groups;
  return (
    <Strip right={<>{again}{close}</>}>
      <div role="status" className="max-w-2xl space-y-0.5">
        <p><b className="font-semibold">{headline}</b> <span className="text-ink-2">Model for {trained.goal.label}.</span>{outOfDate(trained) && <span className="ml-2 rounded bg-warn-soft px-1.5 text-[11px] font-medium text-warn">Out of date: a definition changed</span>}</p>
        {details.map((d) => <p key={d} className="text-[12px] text-ink-2">{d}</p>)}
      </div>
      {trained.goal.task === 'yes_no' && <RiskGroups groups={groups} outcome={trained.goal.outcome} what={trained.goal.what ?? 'rows'} />}
    </Strip>
  );
}

/** Whether the percentages can be believed: tested rows from the lowest predictions to the highest, against what happened. */
function RiskGroups({ groups, outcome, what }: { groups: Group[]; outcome: string; what: string }) {
  const max = Math.max(0.0001, ...groups.flatMap((g) => [g.predicted, g.actual])), pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  return (
    <table className="w-80 shrink-0 text-[12px] tabular-nums">
      <caption className="pb-1 text-left text-ink-2">Tested {what} in {groups.length} equal groups, by predicted chance</caption>
      <thead className="text-left text-[11px] text-muted"><tr><th className="font-normal">Group</th><th className="font-normal">Predicted</th><th className="font-normal" colSpan={2}>Were {outcome}</th></tr></thead>
      <tbody>
        {groups.map((g, i) => (
          <tr key={i}>
            <th scope="row" className="pr-2 text-left font-normal text-ink-2">{i === 0 ? 'Lowest' : i === groups.length - 1 ? 'Highest' : i + 1}</th>
            <td className="pr-2">{pct(g.predicted)}</td>
            <td className="whitespace-nowrap pr-2">{pct(g.actual)} <span className="text-muted">({count(g.total)})</span></td>
            <td className="w-24"><span aria-hidden className="relative block h-2.5 bg-wash"><span className="block h-full bg-[var(--hue-blue)]" style={{ width: `${g.actual / max * 100}%` }} /><span className="absolute -inset-y-0.5 w-0.5 bg-ink" style={{ left: `calc(${g.predicted / max * 100}% - 1px)` }} /></span></td>
          </tr>
        ))}
      </tbody>
      <tfoot className="text-[11px] text-muted"><tr><td colSpan={4}>Bar: what happened. Upright line: what was predicted.</td></tr></tfoot>
    </table>
  );
}

const Strip = ({ children, right }: { children: ReactNode; right: ReactNode }) => (
  <div className="flex min-h-9 items-center gap-3 border-b border-line bg-faint px-4 py-2 text-[13px]">{children}<div className="ml-auto flex shrink-0 gap-1">{right}</div></div>
);
