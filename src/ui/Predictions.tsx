// The model runner's place in the settings menu: whether it is there, how to start it, and what it keeps.
import { useState, type ReactNode } from 'react';
import { connectRunner, DELETE_COMMAND, disconnectRunner, FOLDER, mayReach, RUNNER_COMMAND, useRunner } from '../app/runner';
import { cancelTraining } from '../app/training';
import { useApp } from '../app/store';
import { cx } from './primitives';

const link = 'cursor-pointer text-[12px] text-muted underline decoration-dotted underline-offset-2 hover:text-ink';

export function Predictions() {
  const { status, problem, folder, kept, job } = useRunner();
  const live = useApp((s) => !!s.profile?.live);
  const [code, setCode] = useState('');
  const [shown, setShown] = useState(false);
  /** The browser is about to ask the person for access, and they should know why first. */
  const [asking, setAsking] = useState(false);

  const connect = async () => { setAsking(false); await connectRunner(code); if (useRunner.getState().status === 'ok') setCode(''); };
  const start = async () => { if (await mayReach() === 'ask') setAsking(true); else await connect(); };

  if (live) {
    return (
      <Block status="Unavailable">
        <p>These rows stay in ClickHouse, and training needs a copy of the columns on this computer. Copy the rows into this browser first, then connect the model runner.</p>
      </Block>
    );
  }
  if (status === 'ok') {
    const busy = job?.state === 'working';
    return (
      <Block status={busy ? 'Busy' : 'Connected'} tone="good">
        {busy
          ? <p>{job.lost ? 'The model runner doesn\'t answer just now. Trying again.' : job.n ? `Training a model. Step ${job.n} of ${job.of}: ${job.step}.` : 'Starting to train a model.'} The dashboard stays usable. <button className={link} onClick={() => void cancelTraining().catch(() => {})}>Cancel training</button></p>
          : <p>The model runner on this computer is ready.</p>}
        {busy ? null : kept ? (
          <>
            <p>Training data and models are saved on this computer, in <code className="select-all break-all font-mono">{folder}</code>. They stay after the runner stops. To delete all of them:</p>
            <Command text={DELETE_COMMAND} />
          </>
        ) : <p>Nothing is saved on this computer yet. Training a model saves a copy of the columns it uses.</p>}
        <button className={link} onClick={disconnectRunner}>Disconnect</button>
      </Block>
    );
  }
  if (asking) {
    return (
      <Block status="Not connected">
        <div className="space-y-2 rounded-lg border border-line bg-wash p-2">
          <p>Your browser is about to ask if this page may reach programs on this computer. Choose Allow. This page will talk only to the model runner, at 127.0.0.1, port 4531.</p>
          <div className="flex gap-2">
            <button className="h-8 cursor-pointer rounded-md bg-accent px-3 text-on-ink hover:opacity-85" onClick={() => void connect()}>Continue</button>
            <button className="h-8 cursor-pointer rounded-md px-3 text-ink-2 hover:text-ink" onClick={() => setAsking(false)}>Not now</button>
          </div>
        </div>
      </Block>
    );
  }
  const checking = status === 'checking';
  return (
    <Block status={checking ? 'Connecting' : problem === 'port' ? 'Port in use' : problem === 'code' ? 'Wrong code' : problem === 'blocked' ? 'Blocked by the browser' : problem === 'missing' ? 'Not found' : 'Not connected'} tone={problem && !checking ? 'bad' : undefined}>
      {problem === 'code' ? <p role="alert">That is not the code the model runner printed. It is in the terminal where you started the runner.</p>
        : problem === 'blocked' ? <p role="alert">Your browser blocked access to this computer. Open the site settings, just left of the address, allow access to the local network, then connect again.</p>
          : <>
            <p role={problem ? 'alert' : undefined}>{problem === 'port' ? 'Another program answers on port 4531. Stop it, then start the model runner.' : problem === 'missing' ? 'No model runner answers on this computer.' : 'A small program on your computer trains and predicts.'} {FOLDER ? 'Run this' : 'In DataPier\'s folder, run this'} and leave the terminal open. The first start downloads about 1.3 GB.</p>
            <Command text={RUNNER_COMMAND} />
            <p>It prints a code. Paste it here:</p>
          </>}
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <input value={code} onChange={(e) => setCode(e.target.value)} disabled={checking} type={shown ? 'text' : 'password'} autoComplete="off" spellCheck={false} placeholder="Code from the runner" aria-label="Code from the model runner" className="h-7 min-w-0 flex-1 rounded-md border border-line bg-panel px-2 text-[13px]" />
        <button type="button" className={link} aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
        <button disabled={!code.trim() || checking} className={cx('h-7 rounded-md px-2.5', code.trim() && !checking ? 'cursor-pointer bg-accent text-on-ink hover:opacity-85' : 'cursor-not-allowed bg-wash text-muted')}>{checking ? 'Connecting…' : 'Connect'}</button>
      </form>
    </Block>
  );
}

function Block({ status, tone, children }: { status: string; tone?: 'good' | 'bad'; children: ReactNode }) {
  return (
    <section className="space-y-2 border-y border-line py-3 text-[12px] leading-[18px] text-ink-2" aria-label="Predictions">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-ink">Predictions</h3>
        <span role="status" className={cx('flex items-center gap-1.5', tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : 'text-muted')}>
          <span aria-hidden className={cx('h-2 w-2 rounded-full', tone === 'good' ? 'bg-good' : tone === 'bad' ? 'bg-bad' : 'bg-muted')} />{status}
        </span>
      </div>
      {children}
    </section>
  );
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-h-8 items-center gap-2 rounded-md border border-line bg-faint px-2 py-1.5">
      <code className="min-w-0 flex-1 select-all font-mono text-[11px] text-ink">{text}</code>
      <button className={link} aria-label={`Copy: ${text}`} onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {})}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
