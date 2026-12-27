// What a reader of a published version gets besides the dashboard: what is new since they last read it, the questions they
// sent to its Engineers with the answers, and a way to send one.
import { useState } from 'react';
import { useFlagList, useSince } from '../app/governance';
import { iMay, roleIn, useAccount, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { nothingNew, type Since } from '../core/reviewArtifact';
import { run } from '../tools';
import { Button } from './primitives';
import { day } from './Trust';
import { Problem, useAct } from './Welcome';

/** @guide products 55 What is new since your last visit
 * When you open a Data Product and a newer version was published since you last read it, a line over the dashboard says so: whether the data is new, and which charts, definitions, questions and texts changed. [[Got it]] puts it away until the next version.
 *
 * Only you know which version you read last. It isn't in the audit log.
 */

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** What changed, in one line. Names are left to the details. */
export function sinceWords(x: Since): string {
  const count = (c: { added: string[]; removed: string[]; changed: string[] }, one: string) => [[c.added, 'added'], [c.changed, 'changed'], [c.removed, 'removed']].flatMap(([l, what]) => (l.length ? [`${some(l.length, one)} ${what as string}`] : []));
  const said = [
    x.newData ? 'new data' : '', x.definitions.length ? `${some(x.definitions.length, 'definition')} changed` : '', ...count(x.charts, 'chart'), ...count(x.questions, 'question'), ...count(x.words, 'text'),
    ...count({ ...x.columns, changed: [] }, 'column'), x.filters ? 'other filters' : '',
  ].filter(Boolean).join(', ');
  return nothingNew(x) ? 'Nothing you can see changed' : said[0].toUpperCase() + said.slice(1);
}
const names = (x: Since): [string, string[]][] => ([['Definitions changed', x.definitions], ['Charts added', x.charts.added], ['Charts changed', x.charts.changed], ['Charts removed', x.charts.removed], ['Questions added', x.questions.added], ['Questions changed', x.questions.changed], ['Questions removed', x.questions.removed], ['Texts added', x.words.added], ['Texts changed', x.words.changed], ['Texts removed', x.words.removed], ['Columns added', x.columns.added], ['Columns removed', x.columns.removed]] as [string, string[]][]).filter(([, l]) => l.length);

export function SinceLastVisit() {
  const { of, seen, since } = useSince(), product = useApp((s) => s.product), { busy, error, act } = useAct();
  if (!of || of !== product || of.kind !== 'published') return null;
  const more = since ? names(since) : [];
  return (
    <section data-since={seen} aria-label="Since your last visit" className="mb-6 flex flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-line bg-wash px-4 py-3 text-[13px]">
      <div className="min-w-0 flex-1">
        <p><b className="font-medium">Version {of.at.version} since your last visit.</b> <span className="text-ink-2">{since ? `${sinceWords(since)}.` : `You read version ${seen}, which can't be compared any more.`}</span></p>
        {!!more.length && <details className="mt-1 text-[12px] text-ink-2"><summary className="w-fit cursor-pointer text-muted hover:text-ink">What changed</summary><ul className="mt-1 space-y-0.5">{more.map(([what, l]) => <li key={what} className="break-words">{what}: {l.join(', ')}</li>)}</ul></details>}
        {error && <Problem>{error}</Problem>}
      </div>
      <Button size="sm" disabled={busy} onClick={() => void act(() => run('product.seen', {}))}>Got it</Button>
    </section>
  );
}

/** Whether a question typed here can go to the Engineers: in a published version of one's own workspace. */
export function useCanSend() {
  const product = useApp((s) => s.product), { current } = useWorkspace();
  useWorkspace(roleIn);
  return product?.kind === 'published' && product.at.workspaceId === current?.id && iMay('question.send');
}

/** Under a question asked in Brief. */
export function SendToBuild({ question }: { question: string }) {
  const can = useCanSend(), me = useAccount((s) => s.user?.id), sent = useFlagList((s) => s.flags.some((f) => f.source === 'reader_question' && f.status === 'open' && f.by?.userId === me && f.title === question.trim())), { busy, error, act } = useAct();
  if (!can || !question.trim()) return null;
  if (sent) return <p data-sent role="status" className="text-[13px] text-ink-2">✓ Sent to the Engineers. Their answer shows here, under Your questions.</p>;
  return <div className="text-[13px]"><span className="text-muted">Not what you needed? </span><Button size="sm" disabled={busy} title="The Engineers of this Data Product get your question and your name" onClick={() => void act(() => run('flag.ask', { question: question.trim() }))}>{busy ? 'Sending it…' : 'Send to Build'}</Button>{error && <Problem>{error}</Problem>}</div>;
}

/** What this reader sent, and what came back. */
export function YourQuestions() {
  const me = useAccount((s) => s.user?.id), { flags } = useFlagList(), product = useApp((s) => s.product), [showing, setShowing] = useState(''), { error, act } = useAct();
  const mine = flags.filter((f) => f.source === 'reader_question' && f.by?.userId === me).reverse();
  if (product?.kind !== 'published' || !mine.length) return null;
  return (
    <section aria-label="Your questions" className="card mt-6 px-4 py-3.5 text-[13px]">
      <h2 className="font-semibold">Your questions</h2>
      <ul className="mt-2 divide-y divide-line">{mine.map((f) => (
        <li key={f.id} data-question={f.status} className="py-2.5">
          <p className="break-words font-medium">{f.title}</p>
          {f.reply ? <><p className="mt-1 whitespace-pre-wrap break-words">{f.reply.text}</p><p className="mt-1 text-[12px] text-muted">Answered by {f.reply.by.name}, {day(f.reply.at)}</p>
            {f.reply.question && <Button size="sm" className="mt-2" disabled={showing === f.id} onClick={() => { setShowing(f.id); void act(() => run('flag.showAnswer', { flag: f.id })).finally(() => setShowing('')); }}>{showing === f.id ? 'Working it out…' : 'Show the chart'}</Button>}</>
            : <p className="mt-1 text-[12px] text-muted">Sent {day(f.at)}. Nobody has answered yet.</p>}
        </li>
      ))}</ul>
      {error && <Problem>{error}</Problem>}
    </section>
  );
}
