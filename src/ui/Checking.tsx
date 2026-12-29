// Checking a draft in Build before it is published: each question with its SQL, each piece of writing, and where the
// data came from. Then the last look, and Approve & Publish.
import { useEffect, useMemo, useState } from 'react';
import { hasChanges, loadProducts, useProducts } from '../app/products';
import { iMay, useAccount, useWorkspace } from '../app/person';
import { compileContext, showAnswer, useApp, usePack } from '../app/store';
import { compileQuestion } from '../spec/compile';
import { reviewItems, uncheckedQuestions, type DraftVersion, type ReviewItem } from '../core/stores';
import { preflightWords, publishWords } from '../core/reviewArtifact';
import { run } from '../tools';
import { AutoChart } from './Charts';
import { Fold } from './Fold';
import { Button, cx } from './primitives';
import { blocking, flagsOf } from '../core/flags';
import { useFlagList } from '../app/governance';
import { AnswerSource } from './SqlBlock';
import { ExpiryField } from './Expiry';
import { useWidth } from './width';
import { Dialog } from './Dialog';
import { useReview } from './VersionReview';
import { Problem, useAct } from './Welcome';
import { int } from './format';

/** @guide products 20 Check a draft
 * An Engineer or Owner opens the draft in [[Build]], on the exact data that will be published.
 *
 * - Beside each definition, [[Confirm]] says it is right for this data, and [[Flag]] says what is wrong with it. One that says the same as in the last version, and was confirmed there, isn't asked about again. What is new or changed comes first.
 * - **Questions** are answers kept from Brief. Each shows what was asked, the SQL made from it and its result. Check each one: readers see your name under it.
 * - **Words** are the headings, text and takeaways someone wrote. They don't change with the data, so read them again on every version.
 *
 * To keep a question, ask it in [[Brief]] while the draft is open, then click [[Keep for readers]] under its answer.
 *
 * A check goes when what it was of changes. [[Preview]] shows the draft as a Viewer will see it.
 */

/** @guide products 30 Approve and publish
 * [[Approve & Publish…]] makes a submitted draft version 1, then 2 and so on, with your name on it. A last dialog says in one line what is published, who can read it, how many columns that may say who someone is were left out, and how many questions were reviewed. From then on it never changes.
 *
 * Every publication leaves a **sign-off** that nobody can change: who submitted it, who approved it and when, the release note, and fingerprints of the data and the SQL. You may do both parts yourself, for a team too small for a second person, and the sign-off then says so.
 *
 * Every question has to be checked first, and no error may be open under [Flags](products#flags). An Owner can override one with a note, which readers see. Definitions and words you haven't checked don't stop you, nor does a failed pre-flight check, but they are listed before you publish, and readers see such definitions as assumed. If you also wrote part of the draft, readers are told that too.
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
  // A definition is agreed to. A question and a text are looked over.
  const [verb, was] = kind === 'definition' ? ['Confirm', 'Confirmed'] : ['Check', 'Checked'];
  const set = (ok: boolean) => void act(() => run('product.check', { kind, item, ok }));
  return (
    <span className="flex shrink-0 flex-col items-end">
      {done ? (
        <span className="flex h-7 items-center gap-2 text-[12px] text-good">✓ {was}{!mine(done.by.userId) && ` by ${done.by.name}`}
          <button disabled={busy || changed} aria-label={`Take back the check of ${label}`} className="cursor-pointer text-muted hover:text-ink disabled:cursor-default" onClick={() => set(false)}>Undo</button></span>
      ) : <Button size="sm" aria-label={`${verb} ${label}`} disabled={busy || changed} title={changed ? 'Save your changes first' : undefined} onClick={() => set(true)}>{busy ? '…' : verb}</Button>}
      {error && <span role="alert" className="max-w-48 text-right text-[12px] text-bad">{error}</span>}
    </span>
  );
}

const Says = ({ children }: { children: string }) => <p className="text-[12px] text-muted">{children}</p>;

/** What Build's review has only for a draft. */
export function DraftChecks() {
  const draft = useDraft(), checks = useChecks(), reviewed = useApp((s) => s.reviewed);
  const layout = useApp((s) => s.history.present.layout);
  if (!draft) return null;
  const words = [
    ...(layout.header?.takeaway ? [{ id: 'header', where: 'The dashboard', text: layout.header.takeaway.text }] : []),
    ...layout.tiles.flatMap((t) => (t.source.kind === 'text' || t.source.kind === 'heading' ? [{ id: t.id, where: t.source.kind === 'heading' ? 'Heading' : 'Text', text: t.source.text }] : t.takeaway ? [{ id: t.id, where: t.patch.title ?? 'A chart', text: t.takeaway.text }] : [])),
  ];
  const { origin } = draft, left = (kind: ReviewItem['kind'], ids: string[]) => (checks ? ids.filter((id) => !draft.reviews.some((r) => r.kind === kind && r.item === id)).length : 0);
  const unasked = left('question', reviewed.map((q) => q.id)), unread = left('text', words.map((w) => w.id)), says = (n: number, waits: number) => (!n ? 'None' : waits ? `${waits} of ${n} to check` : checks ? `${n} checked` : String(n));
  return (
    <>
      <Fold label="Questions" says={says(reviewed.length, unasked)} tone={unasked ? 'warn' : checks && reviewed.length ? 'good' : undefined} at={unasked > 0}>
        {!reviewed.length && <Says>None yet. Ask one in Brief, then keep its answer: readers can ask it without a model.</Says>}
        <ul className="divide-y divide-line">{reviewed.map((q) => <Question key={q.id} id={q.id} checks={checks} />)}</ul>
      </Fold>
      <Fold label="Words" says={says(words.length, unread)} tone={unread ? 'warn' : checks && words.length ? 'good' : undefined}>
        <Says>{words.length ? 'Written by someone, so they stay as they are when the data changes.' : 'Nobody wrote any.'}</Says>
        <ul className="divide-y divide-line">{words.map((w) => (
          <li key={w.id} className="flex items-start gap-4 py-2.5"><div className="min-w-0 flex-1"><p className="text-[12px] text-muted">{w.where}</p><p className="whitespace-pre-wrap break-words text-[13px]">{w.text}</p></div>{checks && <CheckIt kind="text" item={w.id} label={`"${w.text.slice(0, 40)}"`} />}</li>
        ))}</ul>
      </Fold>
      {origin && (origin.address || origin.query || origin.notes) && (
        <Fold label="Where the data came from" says={origin.query ? 'A query' : origin.address ? 'An address' : 'Notes'}>
          <Says>Only for the people who make and check drafts. It runs again only if an Engineer refreshes the data.</Says>
          <div className="mt-2 space-y-2 text-[13px]">
            {origin.address && <p className="break-all font-mono text-[12px]">{origin.address}</p>}
            {origin.query && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-wash px-2.5 py-2 font-mono text-[12px]">{origin.query}</pre>}
            {origin.notes && <p className="whitespace-pre-wrap">{origin.notes}</p>}
          </div>
        </Fold>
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
  const draft = useDraft()!, { review, problem } = useReview(draft.productId, draft.version, draft.submission?.at), open = useProducts((s) => !!s.lines.find((l) => l.id === draft.productId)?.public), team = useWorkspace((s) => s.current?.name), checks = useApp((s) => s.checks), failing = checks.filter((c) => c.status === 'failed'), failed = failing.length, warned = checks.filter((c) => c.status === 'warning'), rows = useApp((s) => s.profile?.rows);
  const [expires, setExpires] = useState('');
  const { busy, error, act } = useAct(), { flags } = useFlagList(), stops = blocking(flags, draft.version), overridden = flagsOf(flags, draft.version).filter((f) => f.status === 'overridden'), others = flagsOf(flags, draft.version).filter((f) => f.status === 'open' && !stops.includes(f));
  const fourEyes = useWorkspace((s) => !!s.current?.fourEyes), involved = mine(draft.author.userId) || (!!draft.submission && mine(draft.submission.by.userId)), other = fourEyes && involved;
  // An Owner may have made it public since.
  useEffect(() => { void loadProducts(); }, []);
  // A definition nobody set says nothing to check.
  const unset = new Set(draft.metadata.brief.filter((f) => f.value === null).map((f) => f.id)), counts = (r: ReviewItem) => r.kind !== 'definition' || !unset.has(r.item);
  const all = reviewItems(draft).filter(counts), agreed = new Set(draft.metadata.brief.filter((f) => f.confirmed).map((f) => f.id)), done = (kind: ReviewItem['kind']) => all.filter((x) => x.kind === kind && ((kind === 'definition' && agreed.has(x.item)) || draft.reviews.some((r) => r.kind === kind && r.item === x.item))).length, of = (kind: ReviewItem['kind']) => all.filter((r) => r.kind === kind).length;
  const waiting = uncheckedQuestions(draft), artifact = review?.artifact;
  // The checks of the data are told from the ones that ran now, with why.
  const wrong = artifact?.preflight.filter((l) => l.result === 'fail' && l.id !== 'checks') ?? [];
  const line = (kind: ReviewItem['kind'], what: string, left: string) => {
    const n = done(kind), total = of(kind);
    if (!total) return null;
    return <li className="flex gap-3 py-2"><span aria-hidden className={cx('w-4 shrink-0', n === total ? 'text-good' : 'text-warn')}>{n === total ? '✓' : '!'}</span><span className="min-w-0">{n} of {total} {what} {kind === 'definition' ? 'confirmed' : 'checked'}{n < total && <span className="block text-[12px] text-muted">{left}</span>}</span></li>;
  };
  return (
    <Dialog title={`Approve and publish version ${draft.version}?`} busy={busy} onClose={onClose} actions={<>
      <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || !!waiting.length || !artifact || !!stops.length || other} onClick={() => void act(() => run('product.publish', expires ? { expiresOn: expires } : {})).then((ok) => ok && onClose())}>{busy ? 'Publishing…' : 'Approve & Publish'}</Button>
    </>}>
      {artifact && <p data-publishing className="mt-2 text-[13px] font-medium">{publishWords({ version: draft.version, audience: open ? 'to the public' : `to ${team}`, artifact, questions: done('question') })}</p>}
      {problem && <Problem>{problem}</Problem>}
      <ul className="mt-3 divide-y divide-line text-[13px]">
        {other && <li data-blocker="reviewer" className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-bad">✕</span><span className="min-w-0">Someone else has to approve it<span className="block text-[12px] text-muted">This workspace requires a different reviewer, and you {draft.submission && mine(draft.submission.by.userId) ? 'submitted' : 'made'} this draft.</span></span></li>}
        {stops.map((f) => <li key={f.id} data-blocker={f.kind} className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-bad">✕</span><span className="min-w-0">{f.title}<span className="block text-[12px] text-muted">{f.detail && `${f.detail} `}It stops publishing. {f.source === 'person' ? 'Resolve it' : 'Fix it and submit again'}, or {iMay('error.override') ? 'override it' : 'ask an Owner to override it'} under Flags.</span></span></li>)}
        {overridden.map((f) => <li key={f.id} data-overridden className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-warn">!</span><span className="min-w-0">{f.title}<span className="block text-[12px] text-muted">Overridden by {f.override!.by.name}: {f.override!.note} Readers will see this.</span></span></li>)}
        {others.length > 0 && <li className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-warn">!</span><span className="min-w-0">{others.length} open {others.length === 1 ? 'flag' : 'flags'}, which {others.length === 1 ? "doesn't" : "don't"} stop you<span className="block text-[12px] text-muted">{others.map((f) => f.title).join('. ')}</span></span></li>}
        {line('question', of('question') === 1 ? 'question' : 'questions', `Check ${waiting.map((q) => `“${q.question}”`).join(', ')} first.`)}
        {line('definition', 'definitions and column matches', 'Readers will see the others as assumed.')}
        {line('text', 'headings, texts and takeaways', 'Read the others: they may be about older data.')}
        {failed > 0 && <li className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-bad">!</span><span>{failed} failed {failed === 1 ? 'check' : 'checks'} of the data{failing.map((c) => <span key={c.id} className="block text-[12px] text-ink-2">{c.label}{c.detail && `: ${c.detail}`}</span>)}<span className="block text-[12px] text-muted">Readers will see this too.</span></span></li>}
        {warned.map((c) => <li key={c.id} className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-warn">!</span><span className="min-w-0">{c.label}?<span className="block text-[12px] text-muted">{c.detail}</span></span></li>)}
        {wrong.map((l) => <li key={l.id} className="flex gap-3 py-2"><span aria-hidden className="w-4 shrink-0 text-bad">✕</span><span className="min-w-0">{preflightWords(l)}<span className="block break-words text-[12px] text-muted">{l.items.join(', ')}</span></span></li>)}
      </ul>
      <div data-expires className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3 text-[13px]"><span><b className="font-medium">Current until</b><span className="block text-[12px] text-muted">Optional. After this day, readers see that it is out of date.</span></span><ExpiryField value={expires} onChange={setExpires} /></div>
      <p className="mt-3 border-t border-line pt-3 text-[13px] leading-[1.55] text-ink-2">{open ? <><b className="font-medium text-ink">This goes to the public.</b> Anyone who signs in to DataPier and has the link</> : `Everyone in ${team}`} will be able to read all {int(rows)} rows of it, under your name. A published version never changes: a mistake is corrected in the next one.</p>
      {other ? null : mine(draft.author.userId) ? <p className="mt-2 text-[13px] text-warn">You made this draft yourself, and readers will be told so. Someone else may see what you missed.</p>
        : draft.submission && mine(draft.submission.by.userId) && <p className="mt-2 text-[13px] text-warn">You submitted this draft yourself, and the sign-off will say so.</p>}
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}
