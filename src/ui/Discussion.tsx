// Threads on the open Data Product and its charts, beside the page: the same ones in Explore, Build and Brief. A comment
// can mention people and carry a chart card, which draws itself from its own version's data.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { drawCard, type DrawnCard } from '../app/cards';
import { cannotAttach, closeDiscussion, discussed, dropComment, retryComment, showDiscussion, useDiscussion, type Unsent } from '../app/discussion';
import { useAccount, useWorkspace } from '../app/person';
import { chartTitle, useProducts } from '../app/products';
import { tiles, useApp, useTiles } from '../app/store';
import { completeAt, MAX_COMMENT, mentionedIn, offered, typingMention, type Comment, type Thread } from '../core/discussion';
import { isBlock } from '../core/layout';
import type { Member } from '../core/stores';
import { run } from '../tools';
import { AutoChart } from './Charts';
import { Icon } from './icons';
import { Avatar } from './People';
import { useDot } from './Presence';
import { Button, cx } from './primitives';
import { field, link } from './startStyle';
import { useWidth } from './width';

/** @guide products 52 Talk about the numbers
 * Open a Data Product and click [[Discuss]], or [[Discuss this chart]] on a chart. Threads and their replies are the same in Explore, Build and Brief. Your own work that was never promoted has none, because it never leaves your browser.
 *
 * - Type `@` to mention someone in the workspace. Their bell shows it.
 * - [[Attach a chart]] adds a chart card: a live chart, not a screenshot, stamped with the product, version, filters, and Verified or Draft. It stays on that version when a newer one is published.
 * - A card holds the chart's settings and filters, never its rows. It opens with the reader's own access: someone who can't open a draft only sees that one was attached.
 * - A thread started on a draft is only for who can open that draft. Once the version is published, everyone in the workspace can read it.
 *
 * A comment never verifies anything.
 */

/** Whether the open product has threads for this person: it follows the product, the workspace and the preview. */
export function useDiscussable() {
  useApp((s) => s.product);
  useWorkspace((s) => s.current);
  useWorkspace((s) => s.asViewer);
  return !!discussed();
}

/** Comments on a chart, or on everything when none is named. */
export const useCommentCount = (chart?: string) => useDiscussion((s) => s.threads.filter((t) => chart === undefined || t.chart === chart).reduce((n, t) => n + t.comments.length, 0));

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
/** The open product's charts, by name. */
function useCharts() {
  const shown = useTiles();
  return shown.filter((t) => !isBlock(t) && (t.source.kind === 'brief' || t.source.kind === 'chart')).map((t) => ({ id: t.id, title: chartTitle(t) }));
}

export function DiscussionDrawer() {
  const open = useDiscussion((s) => s.open), can = useDiscussable(), focus = useApp((s) => s.focus);
  if (!open || !can || focus) return null;
  return <Drawer />;
}

function Drawer() {
  const { threads, loaded, problem, about, unsent, productId } = useDiscussion(), product = useApp((s) => s.product)!;
  const charts = useCharts(), list = useRef<HTMLDivElement>(null);
  const titleOf = (chart: string | null) => (chart === null ? 'The Data Product' : charts.find((c) => c.id === chart)?.title ?? 'A chart that isn’t in this version');
  const shown = about === null ? threads : threads.filter((t) => t.chart === about);
  const starting = unsent.filter((u) => u.productId === productId && !u.at.thread && (about === null || u.at.chart === about));
  return (
    <aside aria-label="Discussion" data-discussion onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); closeDiscussion(); } }}
      className="flex w-[360px] shrink-0 flex-col border-l border-line bg-panel max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:max-w-full">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">Discussion</h2>
        <button className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-wash hover:text-ink" onClick={closeDiscussion} aria-label="Close the discussion" title="Close (Esc)">✕</button>
      </header>
      {about !== null && <p className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-1.5 text-[12px] text-muted"><span className="min-w-0 flex-1 truncate">About “{titleOf(about)}”</span><button className={cx(link, 'h-6! text-[12px]!')} onClick={() => showDiscussion()}>Show all</button></p>}
      <div ref={list} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {problem && <p role="alert" className="text-[13px] text-bad">The discussion can't be read. {problem}</p>}
        {!loaded && !problem && <p role="status" className="text-[13px] text-muted">Loading…</p>}
        {loaded && !shown.length && !starting.length && <p className="px-1 text-[13px] text-muted">No comments yet. Ask about a number, or @mention someone who knows.</p>}
        {shown.map((t) => <ThreadView key={t.id} thread={t} title={titleOf(t.chart)} />)}
        {starting.map((u) => <div key={u.key} className="card p-3"><Pending u={u} /></div>)}
      </div>
      <div className="shrink-0 border-t border-line p-3">
        <Composer key={about ?? ''} chart={about ?? undefined} label={about === null ? 'New thread' : `New thread about “${titleOf(about)}”`} draft={product.kind === 'draft'} />
      </div>
    </aside>
  );
}

function ThreadView({ thread, title }: { thread: Thread; title: string }) {
  const focused = useDiscussion((s) => s.focus === thread.id), unsent = useDiscussion((s) => s.unsent).filter((u) => u.at.thread === thread.id);
  const [replying, setReplying] = useState(false), box = useRef<HTMLElement>(null);
  useEffect(() => { if (focused) box.current?.scrollIntoView({ block: 'nearest' }); }, [focused, thread.comments.length]);
  return (
    <section ref={box} data-thread={thread.id} aria-label={`Thread on ${title}`} className={cx('card p-3', focused && 'ring-1 ring-select')}>
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-2"><span className="min-w-0 truncate">{title}</span><span className="shrink-0 font-normal text-muted">· v{thread.version}</span></p>
      {thread.draft && <p data-draft-thread className="mt-1 text-[12px] text-warn">On a draft: only those who can open it see this. Everyone will once v{thread.version} is published.</p>}
      <ul className="mt-2 space-y-3">{thread.comments.map((c) => <CommentView key={c.id} thread={thread} comment={c} />)}</ul>
      {unsent.map((u) => <div key={u.key} className="mt-3"><Pending u={u} /></div>)}
      <div className="mt-2 pl-8">
        {replying ? <Composer thread={thread.id} label="Reply" autoFocus onDone={() => setReplying(false)} /> : <button className={cx(link, 'h-6! text-[12px]!')} onClick={() => setReplying(true)}>Reply</button>}
      </div>
    </section>
  );
}

/** Shown at once, and saved behind it. */
function Pending({ u }: { u: Unsent }) {
  const me = useAccount((s) => s.user);
  return (
    <div data-unsent className="flex items-start gap-2">
      <Avatar person={me} size={24} />
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap break-words text-[13px] text-ink-2">{u.comment.text}</p>
        {u.failed === null ? <p role="status" className="text-[12px] text-muted">Sending…</p>
          : <p role="alert" className="text-[12px] text-bad">Not sent. {u.failed} <button className="cursor-pointer font-medium underline" onClick={() => void retryComment(u.key)}>Try again</button> · <button className="cursor-pointer underline" onClick={() => dropComment(u.key)}>Discard</button></p>}
      </div>
    </div>
  );
}

/** A comment's words, with the people it mentions set apart. */
function Words({ comment }: { comment: Comment }) {
  const people = useDiscussion((s) => s.people).filter((p) => comment.mentions.includes(p.userId));
  const names = people.map((p) => `@${p.name}`).sort((a, b) => b.length - a.length);
  const parts: ReactNode[] = [];
  let rest = comment.text;
  while (rest) {
    const hit = names.map((n) => ({ n, at: rest.toLowerCase().indexOf(n.toLowerCase()) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at || b.n.length - a.n.length)[0];
    if (!hit) { parts.push(rest); break; }
    parts.push(rest.slice(0, hit.at), <span key={parts.length} data-mention className="rounded bg-wash px-0.5 font-medium text-ink">{rest.slice(hit.at, hit.at + hit.n.length)}</span>);
    rest = rest.slice(hit.at + hit.n.length);
  }
  return <p className="whitespace-pre-wrap break-words text-[13px] leading-5">{parts}</p>;
}

function CommentView({ thread, comment }: { thread: Thread; comment: Comment }) {
  const dot = useDot();
  return (
    <li data-comment={comment.id} className="flex items-start gap-2">
      <Avatar person={{ id: comment.by.userId, name: comment.by.name }} size={24} presence={dot(comment.by.userId)} />
      <div className="min-w-0 flex-1">
        <p className="text-[12px]"><b className="font-medium text-ink">{comment.by.name}</b> <span className="text-muted">· {when(comment.at)}</span></p>
        <Words comment={comment} />
        {comment.card && <ChartCard thread={thread} comment={comment} />}
      </div>
    </li>
  );
}

const GONE = {
  draft: () => 'A draft was attached. You can’t open it.',
  deleted: () => 'A draft was attached, and has been deleted since.',
  withdrawn: (v: number) => `Version ${v} was withdrawn, so this chart can’t be opened.`,
  purged: (v: number) => `Version ${v}’s data was deleted, so this chart can’t be drawn.`,
  published: (v: number) => `A chart of version ${v} was attached. You can’t open it.`,
};

function ChartCard({ thread, comment }: { thread: Thread; comment: Comment }) {
  const card = comment.card!, { content, state, version } = card;
  const line = useProducts((s) => s.lines.find((l) => l.id === thread.productId)), title = useApp((s) => s.product?.title ?? '');
  const newest = line?.versions.find((v) => v.state === 'published')?.version;
  const [drawn, setDrawn] = useState<DrawnCard | null>(null), [problem, setProblem] = useState(''), [ref, width] = useWidth<HTMLDivElement>(260), [opening, setOpening] = useState('');
  const draws = !!content && (state === 'published' || state === 'draft');
  const key = draws ? `${thread.productId} ${version} ${state} ${JSON.stringify(content)}` : '';
  useEffect(() => {
    setDrawn(null); setProblem('');
    if (!key) return;
    let alive = true;
    drawCard(thread.productId, version, state === 'draft', content!, thread.chart).then((d) => { if (alive) setDrawn(d); }, (e: Error) => { if (alive) setProblem(e.message); });
    return () => { alive = false; };
    // The key says everything the drawing depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!content) return <p data-card={state} className="mt-2 rounded-lg border border-dashed border-edge px-3 py-2 text-[12px] text-muted">{GONE[state](version)}</p>;
  const verified = !!drawn?.asPublished && !card.draft && state === 'published';
  // While it is being drawn, neither is claimed.
  const stamp = state === 'withdrawn' ? 'Withdrawn' : card.draft || state === 'draft' ? 'Draft' : drawn ? (verified ? 'Verified' : 'Draft') : '';
  return (
    <figure data-card={state} className="mt-2 rounded-lg border border-line bg-reading p-2.5">
      <figcaption className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-[12px] font-semibold leading-4">{content.title}<span data-stamp className="block font-normal text-muted">{title} · v{version}</span></span>
        {stamp && <span data-trust-stamp title={verified ? 'As the published version shows it' : card.draft ? 'Attached from a draft' : state === 'published' ? 'Changed on the screen it was attached from, so nobody verified it' : undefined} className={cx('shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium', verified ? 'text-good' : 'bg-warn-soft text-warn')}>{verified && '✓ '}{stamp}</span>}
      </figcaption>
      <p data-card-filters className="mt-1 text-[11px] text-muted">{drawn ? (drawn.says.length ? drawn.says.join(' · ') : 'No filters') : content.filters.length ? `${content.filters.length} ${content.filters.length === 1 ? 'filter' : 'filters'}` : 'No filters'}</p>
      {newest !== undefined && newest > version && <p data-newer className="mt-1 text-[11px] text-warn">Version {newest} is newer. This stays on v{version}.</p>}
      {state === 'withdrawn' && <p className="mt-1 text-[12px] text-warn">{GONE.withdrawn(version)}</p>}
      {draws && (
        <div ref={ref} className="mt-2 overflow-x-auto">
          {problem ? <p className="text-[12px] text-bad">This chart can't be drawn. {problem}</p>
            : drawn ? <AutoChart rows={drawn.rows} columns={drawn.columns} kind={drawn.kind} width={width} height={150} />
              : <span role="status" aria-label="Drawing the chart" className="shimmer block h-[150px] rounded" />}
        </div>
      )}
      {draws && <button className={cx(link, 'mt-1 h-6! text-[12px]!')} onClick={() => void run('discussion.openCard', { thread: thread.id, comment: comment.id }).then((r) => setOpening(r.ok ? '' : r.error))}>Open v{version} with these filters</button>}
      {opening && <p role="alert" className="text-[12px] text-bad">{opening}</p>}
    </figure>
  );
}

/** Who of the people named can't read a thread on a draft: they won't be told. */
const unheard = (named: Member[], draft: boolean, author: string | undefined) => (draft ? named.filter((p) => !(p.role === 'engineer' || p.role === 'owner' || (p.role === 'analyst' && p.userId === author))) : []);

function Composer({ thread, chart, label, draft, autoFocus, onDone }: { thread?: string; chart?: string; label: string; draft?: boolean; autoFocus?: boolean; onDone?: () => void }) {
  const me = useAccount((s) => s.user?.id), people = useDiscussion((s) => s.people), others = people.filter((p) => p.userId !== me);
  const onDraft = useDiscussion((s) => (thread ? !!s.threads.find((t) => t.id === thread)?.draft : !!draft));
  const author = useApp((s) => s.product?.at.author.userId), charts = useCharts();
  const [text, setText] = useState(''), [caret, setCaret] = useState(0), [attach, setAttach] = useState(''), [picked, setPicked] = useState(0), [hidden, setHidden] = useState(-1), [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const typing = typingMention(text, caret), offers = typing && typing.start !== hidden ? offered(typing.query, others) : [];
  // A name that is complete already isn't offered again.
  const list = offers.length === 1 && typing && text.slice(typing.start + 1, caret) === `${offers[0].name} ` ? [] : offers;
  const named = mentionedIn(text, others), silent = unheard(named, onDraft, author);
  const at = Math.min(picked, list.length - 1);
  const pick = (name: string) => {
    const next = completeAt(text, caret, typing!.start, name);
    setText(next.text); setCaret(next.caret);
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(next.caret, next.caret); });
  };
  const send = () => {
    if (!text.trim()) return;
    const given = { text, mentions: named.map((p) => p.userId), ...(thread ? { thread } : {}), ...(chart ? { chart } : {}), ...(attach ? { attach } : {}) };
    // It is on screen at once. A save that fails keeps it, with "Try again".
    setText(''); setAttach(''); setError(''); onDone?.();
    void run('discussion.comment', given).then((r) => { if (!r.ok && !useDiscussion.getState().unsent.some((u) => u.comment.text === given.text)) { setText(given.text); setError(r.error); } });
  };
  const keys = (e: KeyboardEvent) => {
    if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setPicked((at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length); return; }
    if (list.length && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { e.preventDefault(); pick(list[at].name); return; }
    if (e.key === 'Escape') { if (list.length) { e.preventDefault(); e.stopPropagation(); setHidden(typing!.start); } else if (onDone) { e.preventDefault(); e.stopPropagation(); onDone(); } return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }} className="relative" aria-label={label}>
      {list.length > 0 && (
        <ul role="listbox" aria-label="Mention someone" className="menu absolute bottom-full left-0 z-30 mb-1 w-full p-1">
          {list.map((p, i) => (
            <li key={p.userId} role="option" aria-selected={i === at}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p.name)} className={cx('flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]', i === at && 'bg-wash')}>
                <Avatar person={{ id: p.userId, name: p.name }} size={18} /><span className="min-w-0 flex-1 truncate">{p.name}</span><span className="text-[11px] capitalize text-muted">{p.role}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={box} value={text} maxLength={MAX_COMMENT} rows={2} autoFocus={autoFocus} aria-label={label} placeholder={thread ? 'Reply… @ to mention' : 'Comment… @ to mention'}
        onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setPicked(0); setError(''); }} onSelect={(e) => setCaret(e.currentTarget.selectionStart)} onKeyDown={keys}
        className={cx(field, 'h-auto! resize-none py-1.5')} />
      {silent.length > 0 && <p role="status" className="mt-1 text-[12px] text-warn">{silent.map((p) => p.name).join(', ')} can't open this draft, so won't be told.</p>}
      {error && <p role="alert" className="mt-1 text-[12px] text-bad">{error}</p>}
      <div className="mt-1.5 flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] text-muted">
          <Icon name="explore" size={14} />
          <select value={attach} onChange={(e) => setAttach(e.target.value)} aria-label="Attach a chart" className="min-w-0 flex-1 cursor-pointer truncate rounded-md bg-transparent py-1 text-ink-2">
            <option value="">Attach a chart…</option>
            {charts.map((c) => <option key={c.id} value={c.id} disabled={!!cannotAttach(c.id)}>{c.title}{cannotAttach(c.id) ? ' (save the draft first)' : ''}</option>)}
          </select>
        </label>
        {onDone && <Button size="sm" type="button" variant="ghost" onClick={onDone}>Cancel</Button>}
        <Button size="sm" type="submit" variant="primary" disabled={!text.trim()}>{thread ? 'Reply' : 'Comment'}</Button>
      </div>
    </form>
  );
}

/** On the workspace's line, when the open product has threads. */
export function DiscussButton({ className }: { className: string }) {
  const can = useDiscussable(), open = useDiscussion((s) => s.open), count = useCommentCount();
  if (!can) return null;
  return (
    <button onClick={() => (open ? closeDiscussion() : void run('discussion.open', {}))} aria-expanded={open} aria-label="Discuss" title="Threads on this Data Product and its charts" className={cx(className, open && 'bg-wash text-ink')}>
      <Icon name="ask" size={14} /><span className="max-sm:hidden">Discuss</span>{count > 0 && <span data-comment-count className="tabular-nums text-muted">{count}</span>}
    </button>
  );
}

/** Under a chart that has threads, always in sight. */
export function ChartThreads({ tile }: { tile: string }) {
  const can = useDiscussable(), count = useCommentCount(tile);
  if (!can || !count || !tiles().some((t) => t.id === tile)) return null;
  return <button data-chart-threads onClick={() => void run('discussion.open', { chart: tile })} className="mt-1.5 flex cursor-pointer items-center gap-1 text-[12px] text-muted hover:text-ink hover:underline"><Icon name="ask" size={12} />{count} {count === 1 ? 'comment' : 'comments'}</button>;
}
