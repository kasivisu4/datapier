// Checking a draft in Build before it is published: each question with its SQL, each piece of writing, and where the
// data came from. Then the last look, and Verify & Publish.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { hasChanges } from '../app/products';
import { iMay, useAccount, useWorkspace } from '../app/person';
import { compileContext, showAnswer, useApp, usePack } from '../app/store';
import { compileQuestion } from '../spec/compile';
import { reviewItems, uncheckedQuestions, type DraftVersion, type ReviewItem } from '../core/stores';
import { run } from '../tools';
import { AutoChart } from './Charts';
import { Button, cx } from './primitives';
import { AnswerSource } from './SqlBlock';
import { useWidth } from './width';
import { Problem, useAct } from './Welcome';
import { int } from './format';

/** @guide products 20 Check a draft
 * An Engineer or Owner opens the draft in [[Build]], on the exact data that will be published.
 *
 * - Under each definition, [[Check]] says it is right for this data.
 * - **Questions** are answers kept from Brief. Each shows what was asked, the SQL made from it and its result. Check each one: readers see your name under it.
 * - **Words** are the headings, text and takeaways someone wrote. They don't change with the data, so read them again on every version.
 *
 * To keep a question, ask it in [[Brief]] while the draft is open, then click [[Keep for readers]] under its answer.
 *
 * A check goes when what it was of changes. [[Preview]] shows the draft as a Viewer will see it.
 */

/** @guide products 30 Verify and publish
 * [[Verify & Publish]] makes the draft version 1, then 2 and so on, with your name on it. Everyone in the workspace can read it from then on, and it never changes again.
 *
 * Every question has to be checked first. Definitions and words you haven't checked don't stop you, but they are counted before you publish, and readers see such definitions as assumed. If you also wrote part of the draft, readers are told that too.
 */

export const useDraft = (): DraftVersion | null => useApp((s) => (s.product?.kind === 'draft' ? s.product.at : null));
const mine = (id: string) => id === useAccount.getState().user?.id;

/** Whether the person looking checks things here, rather than writing them. */
export function useChecks() {
  useWorkspace((s) => s.current?.role);
  return !!useDraft() && iMay('review.record');
}

/** Says something was checked, and by whom, or lets the person check it. */
export function CheckIt({ kind, item, label }: ReviewItem & { label: string }) {
  const draft = useDraft(), changed = useApp((s) => hasChanges(s));
  const { busy, error, act } = useAct();
  if (!draft) return null;
  const done = draft.reviews.find((r) => r.kind === kind && r.item === item);
  const set = (ok: boolean) => void act(() => run('product.check', { kind, item, ok }));
  return (
    <span className="flex shrink-0 flex-col items-end">
      {done ? (
        <span className="flex h-7 items-center gap-2 text-[12px] text-good">✓ Checked{!mine(done.by.userId) && ` by ${done.by.name}`}
          <button disabled={busy || changed} aria-label={`Take back the check of ${label}`} className="cursor-pointer text-muted hover:text-ink disabled:cursor-default" onClick={() => set(false)}>Undo</button></span>
      ) : <Button size="sm" aria-label={`Check ${label}`} disabled={busy || changed} title={changed ? 'Save your changes first' : undefined} onClick={() => set(true)}>{busy ? '…' : 'Check'}</Button>}
      {error && <span role="alert" className="max-w-48 text-right text-[12px] text-bad">{error}</span>}
    </span>
  );
}

const Card = ({ title, says, children }: { title: string; says?: string; children: ReactNode }) => (
  <section aria-label={title} className="card px-4 py-3.5"><h2 className="text-[13px] font-semibold">{title}</h2>{says && <p className="mt-0.5 text-[12px] text-muted">{says}</p>}<div className="mt-2">{children}</div></section>
);

/** What Build's review has only for a draft. */
export function DraftChecks() {
  const draft = useDraft(), checks = useChecks(), reviewed = useApp((s) => s.reviewed);
  const layout = useApp((s) => s.history.present.layout);
  if (!draft) return null;
  const words = [
    ...(layout.header?.takeaway ? [{ id: 'header', where: 'The dashboard', text: layout.header.takeaway.text }] : []),
    ...layout.tiles.flatMap((t) => (t.source.kind === 'text' || t.source.kind === 'heading' ? [{ id: t.id, where: t.source.kind === 'heading' ? 'Heading' : 'Text', text: t.source.text }] : t.takeaway ? [{ id: t.id, where: t.patch.title ?? 'A chart', text: t.takeaway.text }] : [])),
  ];
  const { origin } = draft;
  return (
    <>
      <Card title="4. Questions" says={reviewed.length ? undefined : 'None yet. Ask one in Brief, then keep its answer: readers can ask it without a model.'}>
        <ul className="divide-y divide-line">{reviewed.map((q) => <Question key={q.id} id={q.id} checks={checks} />)}</ul>
      </Card>
      <Card title="5. Words" says={words.length ? 'Written by someone, so they stay as they are when the data changes.' : 'Nobody wrote any.'}>
        <ul className="divide-y divide-line">{words.map((w) => (
          <li key={w.id} className="flex items-start gap-4 py-2.5"><div className="min-w-0 flex-1"><p className="text-[12px] text-muted">{w.where}</p><p className="whitespace-pre-wrap break-words text-[13px]">{w.text}</p></div>{checks && <CheckIt kind="text" item={w.id} label={`"${w.text.slice(0, 40)}"`} />}</li>
        ))}</ul>
      </Card>
      {origin && (
        <Card title="Where the data came from" says="Only for the people who make and check drafts. Nothing runs this query.">
          <div className="space-y-2 text-[13px]">
            {origin.address && <p className="break-all font-mono text-[12px]">{origin.address}</p>}
            {origin.query && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-wash px-2.5 py-2 font-mono text-[12px]">{origin.query}</pre>}
            {origin.notes && <p className="whitespace-pre-wrap">{origin.notes}</p>}
          </div>
        </Card>
      )}
    </>
  );
}

/** A question, what it is worked out from, and what it says on this data. */
function Question({ id, checks }: { id: string; checks: boolean }) {
  const q = useApp((s) => s.reviewed.find((x) => x.id === id))!, brief = useApp((s) => s.history.present.brief), pack = usePack();
  const answer = useApp((s) => Object.values(s.answers).findLast((a) => a.status === 'done' && a.keptAs === id && a.brief === s.history.present.brief));
  const made = useMemo(() => compileQuestion(q.chart, compileContext(pack.viewName), pack.viewName), [q, pack, brief]);
  const { busy, error, act } = useAct();
  const [ref, width] = useWidth<HTMLDivElement>(600);
  const look = () => act(() => showAnswer(q.question, q.title, q.explanation, { spec: q.chart }, { keptAs: id, quiet: true }).then(() => ({ ok: true }), (e: Error) => ({ ok: false, error: e.message })));
  // Its result is on screen with its SQL, so that nobody checks one without the other.
  useEffect(() => { if (!answer && made.ok) void look(); }, [answer, made.ok]);
  return (
    <li className="py-3.5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1"><p className="text-[13px] font-medium">{q.question}</p><p className="text-[12px] text-muted">{q.explanation}</p></div>
        <Button size="sm" variant="ghost" aria-label={`Remove "${q.question}"`} onClick={() => void run('product.dropQuestion', { question: id })}>Remove</Button>
        {checks && answer && <CheckIt kind="question" item={id} label={`"${q.question}"`} />}
      </div>
      <div ref={ref} className="mt-3 space-y-3">
        {made.ok ? <AnswerSource spec={q} sql={made.sql} /> : <Problem>{made.error}</Problem>}
        {answer?.rows ? <div className="overflow-x-auto"><p className="mb-2 text-[12px] font-medium">{q.title}</p><AutoChart rows={answer.rows} columns={answer.columns!} kind={answer.plan!.chart} width={Math.min(width, 640)} height={200} /></div> : busy && <p className="text-[12px] text-muted" role="status">Working it out…</p>}
        {error && <Problem>{error}</Problem>}
      </div>
    </li>
  );
}

// ---------- The last look ----------

export function PublishDialog({ onClose }: { onClose: () => void }) {
  const draft = useDraft()!, team = useWorkspace((s) => s.current?.name), checks = useApp((s) => s.checks), failing = checks.filter((c) => c.status === 'failed'), failed = failing.length, rows = useApp((s) => s.profile?.rows);
  const { busy, error, act } = useAct();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  // A definition nobody set says nothing to check.
  const unset = new Set(draft.metadata.brief.filter((f) => f.value === null).map((f) => f.id)), counts = (r: ReviewItem) => r.kind !== 'definition' || !unset.has(r.item);
  const all = reviewItems(draft).filter(counts), done = (kind: ReviewItem['kind']) => draft.reviews.filter((r) => r.kind === kind && counts(r)).length, of = (kind: ReviewItem['kind']) => all.filter((r) => r.kind === kind).length;
  const waiting = uncheckedQuestions(draft);
  const line = (kind: ReviewItem['kind'], what: string, left: string) => {
    const n = done(kind), total = of(kind);
    if (!total) return null;
    return <li className="flex gap-3 py-2"><span aria-hidden className={cx('w-4 shrink-0', n === total ? 'text-good' : 'text-warn')}>{n === total ? '✓' : '!'}</span><span className="min-w-0">{n} of {total} {what} checked{n < total && <span className="block text-[12px] text-muted">{left}</span>}</span></li>;
  };
  return (
    <dialog ref={box} aria-label={`Verify and publish version ${draft.version}`} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }} className="m-auto w-[calc(100vw-32px)] max-w-[520px] rounded-xl border border-line bg-panel p-6 text-ink shadow-xl backdrop:bg-black/30">
      <h2 className="text-[16px] font-semibold">Verify and publish version {draft.version}?</h2>
      <ul className="mt-3 divide-y divide-line text-[13px]">
        {line('question', of('question') === 1 ? 'question' : 'questions', `Check ${waiting.map((q) => `“${q.question}”`).join(', ')} first.`)}
        {line('definition', 'definitions and column matches', 'Readers will see the others as assumed.')}
        {line('text', 'headings, texts and takeaways', 'Read the others: they may be about older data.')}
        {failed > 0 && <li className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-bad">!</span><span>{failed} failed {failed === 1 ? 'check' : 'checks'} of the data{failing.map((c) => <span key={c.id} className="block text-[12px] text-ink-2">{c.label}{c.detail && `: ${c.detail}`}</span>)}<span className="block text-[12px] text-muted">Readers will see this too.</span></span></li>}
      </ul>
      <p className="mt-3 border-t border-line pt-3 text-[13px] leading-[1.55] text-ink-2">Everyone in {team} will be able to read all {int(rows)} rows of it, under your name. A published version never changes: a mistake is corrected in the next one.</p>
      {mine(draft.author.userId) && <p className="mt-2 text-[13px] text-warn">You made this draft yourself, and readers will be told so. Someone else may see what you missed.</p>}
      {error && <Problem>{error}</Problem>}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy || !!waiting.length} onClick={() => void act(() => run('product.publish', {})).then((ok) => ok && onClose())}>{busy ? 'Publishing…' : 'Verify & Publish'}</Button>
      </div>
    </dialog>
  );
}
