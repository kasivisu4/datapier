// Flags in Build: what the fixed checks, a model or a reviewer found in a version, how each was settled, and the questions
// readers sent. The rules are in core/flags.ts; the database holds everyone to them.
import { useState, type FormEvent, type ReactNode } from 'react';
import { useFlagList } from '../app/governance';
import { prompt } from '../app/prompt';
import { iMay, roleIn, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { blocks, flagsOf, SEVERITIES, type Flag, type Severity } from '../core/flags';
import { leftOutSql, SILVER_VIEW, sourceOf } from '../core/pack';
import { MAX_NOTE } from '../core/reviewArtifact';
import { run } from '../tools';
import { usePack } from '../app/store';
import { openInSql } from './openInSql';
import { Button, cx } from './primitives';
import { field } from './startStyle';
import { day } from './Trust';
import { Problem, useAct } from './Welcome';

/** @guide products 22 Flags
 * When a draft is submitted, DataPier looks for the same things every time, and what it finds is under **Flags** in [[Build]].
 *
 * | Flag | When | It is |
 * | --- | --- | --- |
 * | Rows left out that no confirmed definition explains | Any | A warning. An error over 5% of the rows |
 * | Rows a cleaning query makes twice | Any | A warning. An error over 1% of the rows |
 * | A column with many more missing values than in the last version | 10 percentage points or more | A warning |
 * | A reviewed question that no longer works | Any | An error |
 *
 * Rows that a confirmed definition leaves out are listed under **Rows kept at each step**, and are not flagged.
 *
 * An **error** keeps the version from being published. Fix it and submit again, or confirm the definition behind it. An Owner can instead click [[Override…]] and write why it is fine. Readers see that note and the name behind it.
 *
 * An Engineer can also raise one: click [[Flag]] beside a definition, or [[Raise a flag]]. [[Ask AI to look]] lets the connected model suggest some. What a model suggests never stops a version. [[Resolve]] settles any flag but an error a check found.
 */


const SOURCE = { check: 'Fixed check', ai: 'AI suggestion', person: 'Reviewer', reader_question: 'Reader' } as const;
const TONE: Record<Severity, string> = { error: 'border-l-bad!', warning: 'border-l-warn!', info: 'border-l-edge!' };
const WORD: Record<Severity, string> = { error: 'Error', warning: 'Warning', info: 'Note' };

const settledWords = (f: Flag) => {
  if (f.override) return `Overridden by ${f.override.by.name}, ${day(f.override.at)}: ${f.override.note}`;
  const r = f.resolved!;
  return `${r.how === 'gone' ? 'Fixed' : r.how === 'checked' ? `Settled by checking the definition${r.by ? `, ${r.by.name}` : ''}` : `Resolved by ${r.by?.name}`}, ${day(r.at)}${r.note ? `: ${r.note}` : ''}`;
};

/** A few words, then a button that does something with them. */
function Say({ label, doing, action, needed, max = MAX_NOTE, onDone, onSend }: { label: string; doing: string; action: string; needed?: boolean; max?: number; onDone: () => void; onSend: (text: string) => Promise<{ ok: boolean; error?: string }> }) {
  const [text, setText] = useState(''), { busy, error, act } = useAct();
  const send = async (e: FormEvent) => { e.preventDefault(); if (await act(() => onSend(text.trim()))) onDone(); };
  return (
    <form className="mt-2 w-full" onSubmit={(e) => void send(e)}>
      <label className="block text-[12px] font-medium">{label}<textarea autoFocus value={text} maxLength={max} rows={2} onChange={(e) => setText(e.target.value)} className={cx(field, 'mt-1 h-16! py-1.5 font-normal')} /></label>
      {error && <Problem>{error}</Problem>}
      <div className="mt-2 flex gap-2"><Button size="sm" type="submit" variant="primary" disabled={busy || (needed && !text.trim())}>{busy ? doing : action}</Button><Button size="sm" variant="ghost" type="button" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function FlagRow({ flag: f }: { flag: Flag }) {
  const pack = usePack(), brief = useApp((s) => s.history.present.brief), profile = useApp((s) => s.profile), draft = useApp((s) => s.product?.kind === 'draft');
  const [asking, setAsking] = useState<'resolve' | 'override' | null>(null);
  const rows = f.kind === 'rows_dropped' && profile && !(f.item === SILVER_VIEW && !brief.silver)
    ? (f.item === SILVER_VIEW ? leftOutSql(SILVER_VIEW, profile.columns.map((c) => c.name)) : leftOutSql(pack.viewName, profile.columns.map((c) => c.name), sourceOf(brief))) : null;
  const done = () => setAsking(null), stops = blocks({ ...f, status: 'open' });
  return (
    <li data-flag={`${f.source} ${f.severity} ${f.status}`} className={cx('flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-l-4 border-line px-3 py-2', f.status === 'open' ? TONE[f.severity] : 'border-l-edge!')}>
      <span className="w-40 shrink-0 text-[12px] text-muted max-sm:w-full"><b className={cx('font-medium', f.status === 'open' && (f.severity === 'error' ? 'text-bad' : f.severity === 'warning' ? 'text-warn' : 'text-ink-2'))}>{WORD[f.severity]}</b> · {SOURCE[f.source]}{f.by && f.source === 'person' && <span className="block">{f.by.name}</span>}</span>
      <div className="min-w-0 flex-1 text-[13px]">
        <p className="break-words">{f.title}</p>
        {f.detail && <p className="break-words text-[12px] text-muted">{f.detail}</p>}
        {f.status !== 'open' && <p data-settled className="whitespace-pre-wrap break-words text-[12px] text-ink-2">{settledWords(f)}</p>}
      </div>
      {rows && f.status !== 'resolved' && <Button size="sm" onClick={() => void openInSql(rows)}>Open in SQL</Button>}
      {draft && f.status === 'open' && !asking && <>
        {stops && iMay('error.override') && <Button size="sm" onClick={() => setAsking('override')}>Override…</Button>}
        {!(f.source === 'check' && f.severity === 'error') && iMay('flag.resolve') && <Button size="sm" onClick={() => setAsking('resolve')}>Resolve</Button>}
      </>}
      {asking === 'override' && <Say label="Why can it be published with this error? Readers see your note and your name." needed action="Override" doing="Overriding…" onDone={done} onSend={(note) => run('flag.override', { flag: f.id, note })} />}
      {asking === 'resolve' && <Say label="What came of it (optional)" action="Resolve" doing="Resolving…" onDone={done} onSend={(note) => run('flag.resolve', { flag: f.id, ...(note ? { note } : {}) })} />}
    </li>
  );
}

/** Says what is wrong with a definition, or with the draft. */
export function RaiseFlag({ about, onDone }: { about: string; onDone: () => void }) {
  const [severity, setSeverity] = useState<Severity>('warning');
  return (
    <div className="mt-2 w-full rounded-lg border border-line p-3">
      <label className="flex items-center gap-2 text-[12px] font-medium">It is
        <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)} className={cx(field, 'w-auto! cursor-pointer font-normal')}>
          {SEVERITIES.map((s) => <option key={s} value={s}>{s === 'error' ? 'An error: it stops publishing' : s === 'warning' ? 'A warning' : 'A note'}</option>)}
        </select>
      </label>
      <Say label="What is wrong?" needed max={1000} action="Raise the flag" doing="Raising it…" onDone={onDone} onSend={(title) => run('flag.raise', { about, severity, title })} />
    </div>
  );
}

const LOOK = 'Look through this draft for problems a reviewer should know about: definitions that may be wrong, charts that mislead, and checks that failed. Flag each one you find.';

/** The flags of the version that is open. */
export function VersionFlags() {
  const product = useApp((s) => s.product), { flags, loaded, problem } = useFlagList(), model = useApp((s) => s.llmStatus === 'ok');
  useWorkspace(roleIn);
  const [raising, setRaising] = useState(false), [asked, setAsked] = useState(false);
  if (!product) return null;
  const all = flagsOf(flags, product.at.version), open = all.filter((f) => f.status !== 'resolved'), settled = all.filter((f) => f.status === 'resolved'), draft = product.kind === 'draft';
  const order = (f: Flag) => (f.status === 'overridden' ? 3 : SEVERITIES.indexOf(f.severity));
  return (
    <div className="space-y-2">
      {problem && <Problem>The flags can't be read. {problem}</Problem>}
      {!all.length && loaded && !problem && <p className="text-[12px] text-muted">{draft && !product.at.submitted ? 'The fixed checks run when the draft is submitted.' : 'The fixed checks found nothing in this version.'}</p>}
      {!!open.length && <ul aria-label="Flags of this version" className="space-y-2">{[...open].sort((a, b) => order(a) - order(b)).map((f) => <FlagRow key={f.id} flag={f} />)}</ul>}
      {!!settled.length && <details><summary className="inline-block cursor-pointer list-none text-[12px] text-muted hover:text-ink"><span className="text-good">✓</span> {settled.length} settled <span aria-hidden>▾</span></summary><ul className="mt-2 space-y-2">{settled.map((f) => <FlagRow key={f.id} flag={f} />)}</ul></details>}
      {draft && !raising && <div className="flex flex-wrap items-center gap-2">
        {iMay('flag.resolve') && <Button size="sm" onClick={() => setRaising(true)}>Raise a flag</Button>}
        {model && <Button size="sm" disabled={asked} title="It suggests flags, which never stop a version" onClick={() => { setAsked(true); void prompt(LOOK).finally(() => setAsked(false)); }}>{asked ? 'Looking…' : 'Ask AI to look'}</Button>}
      </div>}
      {raising && <RaiseFlag about="draft" onDone={() => setRaising(false)} />}
    </div>
  );
}
