// The conversation: each kind of item, shown compact above the prompt bar or in full in the history drawer.
import { filterSays } from '../core/filter';
import { readable } from '../core/number';
import { useEffect, useMemo, useRef, useState } from 'react';
import { answerTileId, ask, askAgain, brief as currentBrief, fieldTypes, inTalk, isWorking, useApp, usePack, useTalk, useTiles, type Answer, type ChatItem } from '../app/store';
import type { Row } from '../engine/duckdb';
import { maturingNote } from '../core/maturing';
import { run } from '../tools';
import { answerOpen, approve, choose, discard, retry } from '../app/prompt';
import { pickQuestions } from '../core/questions';
import type { BriefField } from '../core/types';
import { AutoChart, ForecastChart, ImpactBars } from './Charts';
import { AnswerSource, SqlBlock } from './SqlBlock';
import { ModelDetail, ThinkingBlock } from './Logs';
import { useLog } from '../app/log';
import { useWidth } from './width';
import { usageOf, usageWords } from '../app/usage';
import { Button, cx, StatusBadge, Tag } from './primitives';

/** @guide start 20 2. Answer a question or two
 * Click **Draft** at the top of Explore to see how many definitions are only assumed. Click **Answer questions** there and choose: each choice shows what it does to the number first. You can skip them all; they stay marked as [assumed](brief).
 */

/** One conversation item. `compact` is the version shown above the prompt bar. */
export function ChatItemView({ item: c, compact = false, said = false }: { item: ChatItem; compact?: boolean; /** A reply already says what the answer is. Its own explanation was written before the query ran. */ said?: boolean }) {
  const answers = useApp((s) => s.answers);
  if (c.kind === 'note') {
    return (
      <p className={cx(compact ? 'text-[13px] leading-5 text-ink line-clamp-3' : 'px-1 text-xs leading-relaxed text-ink-2', c.undone && 'text-muted')}>
        {c.undone ? withoutUndoHint(c.text) : c.text}{c.undone && <UndoneMark />}
      </p>
    );
  }
  if (c.kind === 'user' && compact) return <div className="flex justify-end pl-10"><p className="max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] bg-wash px-3.5 py-2 text-[13px] leading-5">{c.text}</p></div>;
  if (c.kind === 'user') return <p className="ml-10 rounded-lg bg-wash px-3 py-2 text-[12.5px] leading-relaxed text-ink">{c.text}</p>;
  if (c.kind === 'run') return <RunCard item={c} compact={compact} />;
  if (c.kind === 'open') return <OpenCard item={c} />;
  if (c.kind === 'choice') {
    return (
      <div className="rounded-lg border border-line bg-panel p-3">
        <p className="text-xs font-medium">{c.text}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {c.options.map((o) => (
            <Button key={o.label} size="sm" variant={c.chosen === o.label ? 'primary' : 'default'} disabled={!!c.chosen} onClick={() => void choose(c.id, o.label)}>{o.label}</Button>
          ))}
        </div>
      </div>
    );
  }
  return answers[c.answerId]?.status === 'done' && compact ? <CompactAnswer answer={answers[c.answerId]} said={said} /> : <AnswerCard answer={answers[c.answerId]} item={c.id} compact={compact} said={said} />;
}

/** Whether the model replied in words to the question this item came from. */
const repliedTo = (chat: ChatItem[], i: number) => {
  const from = chat.findLastIndex((c, k) => k <= i && c.kind === 'user'), next = chat.findIndex((c, k) => k > i && c.kind === 'user');
  return chat.slice(Math.max(0, from), next < 0 ? undefined : next).some((c) => c.kind === 'run' && !!c.message);
};

/** The whole conversation, on demand: a panel that slides over the right edge. */
export function HistoryDrawer() {
  const open = useApp((s) => s.historyOpen);
  const chat = useTalk('explore');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) end.current?.scrollIntoView({ block: 'end' });
  }, [open, chat.length]);
  if (!open) return null;
  // Docked beside the canvas, not over it: the canvas and its prompt bar make room.
  return (
    <aside className="flex w-[340px] shrink-0 max-sm:fixed max-sm:inset-0 max-sm:z-40 max-sm:w-full flex-col border-l border-line bg-panel">
      <header className="flex items-center justify-between px-4 pb-1 pt-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Conversation</h2>
        <button className="cursor-pointer px-1 text-muted hover:text-ink" aria-label="Close conversation" onClick={() => useApp.setState({ historyOpen: false })}>✕</button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-6 pt-2">
        {chat.length === 0 && <p className="text-xs text-muted">Nothing yet.</p>}
        {chat.map((c, i) => <ChatItemView key={c.id} item={c} said={repliedTo(chat, i)} />)}
        <div ref={end} />
      </div>
    </aside>
  );
}

/** The few questions that change the numbers most, over the dashboard they change. */
export function Questions() {
  const brief = useApp((s) => s.history.present.brief);
  const mode = useApp((s) => s.mode);
  const skipped = useApp((s) => s.skipped);
  const qs = useMemo(() => pickQuestions(brief, mode, new Set(skipped)), [brief, mode, skipped]);
  return (
    <section aria-label="Questions" className="mx-auto max-w-2xl space-y-3">
      <div className="flex items-end justify-between gap-3">
        <p className="text-xs text-ink-2">Each one changes the numbers, and the charts follow your answer. Skipped ones stay marked as assumptions.</p>
        <Button size="sm" variant="ghost" onClick={() => void run('questions.skipAll', {})}>Skip all</Button>
      </div>
      {qs.map((q, i) => <QuestionCard key={q.id} field={q} n={i + 1} />)}
    </section>
  );
}

function QuestionCard({ field: f, n }: { field: BriefField; n: number }) {
  const labels = Object.fromEntries(f.options.map((o) => [o.id, o.label]));
  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[13px] font-medium">{n}. {f.label}?</div>
        <StatusBadge status={f.status} />
      </div>
      {f.impact && (
        <div className="mt-2">
          <div className="mb-1.5 text-[11px] text-muted">
            {f.impact.metric}, under each choice. They differ by <b className="text-ink">{f.impact.unit === '%' ? `${f.impact.spread.toFixed(2)} points` : readable(Math.round(f.impact.spread))}</b>.
          </div>
          <ImpactBars values={f.impact.values} labels={labels} current={f.value} unit={f.impact.unit} />
        </div>
      )}
      {f.reason && <p className="mt-2 text-[11px] text-muted">Drafted because: {f.reason}</p>}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {f.options.map((o) => (
          <Button key={o.id} size="sm" variant={o.id === f.value ? 'primary' : 'default'} onClick={() => void run('brief.set', { field: f.id, value: o.id })}>
            {o.label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => void run('questions.skip', { field: f.id })}>Skip</Button>
      </div>
    </div>
  );
}

/** Which rows an answer read: the ones its question named, which narrow nothing else, and the dashboard's own filters. */
export function AnswerRows({ answer: a, className }: { answer: Answer; className?: string }) {
  const own = a.spec?.chart.filter ?? [];
  return (
    <>
      {own.length > 0 && <p data-own-filter className={cx(className, 'text-ink-2')} title="Only this answer is narrowed. The dashboard shows what it did before.">Only in this answer: {own.map((f) => filterSays(f, a.brief ?? currentBrief(), fieldTypes())).join('; ')}</p>}
      {a.filtered && (
        <p className={cx(className, a.filtered.applied ? 'text-ink-2' : 'text-warn')} title={a.filtered.applied ? 'The dashboard filters applied to this answer. Open in SQL runs without them.' : 'This SQL reads the raw table, which filters do not reach.'}>
          {a.filtered.applied ? 'Filtered like the dashboard: ' : 'Not filtered (reads the raw table). The dashboard shows: '}{a.filtered.filters.join('; ')}
        </p>
      )}
    </>
  );
}

/** An answer over the dashboard: what it says, its chart, how far to trust it, and keeping it. The rest is in the conversation. */
function CompactAnswer({ answer: a, said }: { answer: Answer; said: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>(700);
  const pinned = useTiles().some((t) => t.id === answerTileId(a.id));
  const [showSql, setShowSql] = useState(false);
  const writing = useApp((s) => s.chat.at(-1)?.kind !== 'user' && s.chat.some((c) => c.kind === 'run' && c.status === 'running') && s.chat.findLast((c) => c.kind === 'answer')?.answerId === a.id);
  const plan = a.plan!;
  const assumed = (a.uses ?? []).filter((u) => u.status !== 'confirmed');
  const link = 'cursor-pointer text-[13px] font-medium text-ink hover:underline hover:underline-offset-2';
  return (
    <div className="space-y-2">
      {(!said || a.forecast) && plan.explanation && <p className="text-[13px] leading-5">{plan.explanation}</p>}
      <p className="text-[12px] font-medium">{plan.title || a.question}{a.forecast && <span className="ml-2 rounded border border-dashed border-ink px-1.5 text-[11px]">Predicted</span>}</p>
      <div ref={ref}>{a.forecast ? <ForecastChart forecast={a.forecast} height={130} /> : <AutoChart rows={a.rows!} columns={a.columns!} kind={plan.chart} width={width} height={150} />}</div>
      {a.forecast && <p className="text-[12px] text-muted">{a.forecast.test}</p>}
      {!a.forecast && <Maturing sql={plan.sql} rows={a.rows} columns={a.columns} />}
      <AnswerRows answer={a} className="text-[12px]" />
      <p className="text-[12px] text-muted" title={assumed.map((u) => `${u.label}: ${u.value}`).join('\n') || undefined}><span className="font-medium text-warn">Draft — not verified</span>{assumed.length > 0 && ` · ${assumed.length} assumed ${assumed.length === 1 ? 'definition' : 'definitions'}`}</p>
      {showSql && <AnswerSource spec={a.spec} sql={plan.sql} />}
      <div className="flex items-center justify-between pt-1">
        {a.forecast || writing ? <span /> : pinned ? <span className="text-[13px] text-muted">Pinned to dashboard</span> : <button className={link} onClick={() => void run('layout.pinAnswer', { answer: a.id })}>Pin to dashboard</button>}
        <button className={cx(link, 'font-normal! text-ink-2')} onClick={() => setShowSql(!showSql)}>{showSql ? 'Hide SQL' : 'Show SQL'}</button>
      </div>
    </div>
  );
}

function AnswerCard({ answer: a, item, compact = false, said = false }: { answer: Answer; item?: string; compact?: boolean; said?: boolean }) {
  const tiles = useTiles();
  // A prediction's SQL only read the past, so its chart and method come first.
  const [showSql, setShowSql] = useState(!compact && !a?.forecast);
  const [showPrompt, setShowPrompt] = useState(false);
  if (!a) return null;
  const pinned = tiles.some((t) => t.id === answerTileId(a.id));
  if (a.status === 'thinking') {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-line p-3 text-xs text-ink-2">
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" /> Working it out…
      </div>
    );
  }
  if (a.status === 'error') {
    return (
      <div className="rounded-lg bg-bad-soft p-3 text-xs">
        <p className="text-bad">{a.error}</p>
        {a.retry && item && <TryAgain item={item} onRetry={() => askAgain(a.id)} />}
        <Why text={a.why} />
        <Thoughts run={a.id} className="mt-1.5" />
        <SentPrompts run={a.id} className="mt-1.5" />
      </div>
    );
  }
  if (a.status === 'clarify' && a.plan) {
    return (
      <div className="rounded-lg border border-warn/40 bg-warn-soft/40 p-3">
        <p className="text-xs font-medium">{a.plan.clarify_question || 'Which do you mean?'}</p>
        <div className="mt-2 flex flex-col gap-1.5">
          {a.plan.options.map((o) => (
            <Button key={o.label} size="sm" className="justify-start" onClick={() => void ask(o.question, { noClarify: true })}>{o.label}</Button>
          ))}
        </div>
      </div>
    );
  }
  const plan = a.plan!;
  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[13px] font-medium">{plan.title || a.question}</div>
        {a.forecast ? <span className="h-4.5 shrink-0 rounded border border-dashed border-ink px-1.5 text-[11px] font-medium leading-4 text-ink">Predicted</span> : <Tag tone={pinned ? 'accent' : 'warn'}>{pinned ? 'Pinned' : 'Temporary'}</Tag>}
      </div>
      <AnswerRows answer={a} className="mt-1 text-[11px]" />
      <div className="mt-2">{a.forecast ? <ForecastChart forecast={a.forecast} height={compact ? 130 : 170} /> : <AutoChart rows={a.rows!} columns={a.columns!} kind={plan.chart} height={compact ? 110 : 150} />}</div>
      {(!said || a.forecast) && plan.explanation && <p className="mt-1 text-xs text-ink-2">{plan.explanation}</p>}
      {a.forecast && <p className="mt-1 text-[11px] text-muted">{a.forecast.test}</p>}
      <Thoughts run={a.id} className="mt-2" />
      {a.uses && a.uses.length > 0 && (a.forecast ? (
        <details className="mt-2 text-xs text-ink-2">
          <summary className="cursor-pointer">Rests on {a.uses.length} {a.uses.length === 1 ? 'choice' : 'choices'}{a.uses.some((u) => u.status !== 'confirmed') && <span className="text-warn"> · {a.uses.filter((u) => u.status !== 'confirmed').length} assumed</span>}</summary>
          <ul className="mt-1 space-y-1">{a.uses.map((u) => <li key={u.id}>{u.label}: {u.value} <span className={u.status === 'confirmed' ? 'text-good' : 'text-warn'}>({u.status})</span></li>)}</ul>
        </details>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1">
          {a.uses.map((u) => <Tag key={u.id} tone={u.status === 'confirmed' ? 'accent' : 'warn'}>{u.label}: {u.value} ({u.status})</Tag>)}
        </div>
      ))}
      {showSql && <AnswerSource spec={a.spec} sql={plan.sql} className="mt-2" />}
      <div className="mt-2 flex items-center gap-1.5">
        {!pinned && !a.forecast && <Button size="sm" onClick={() => void run('layout.pinAnswer', { answer: a.id })}>Pin to dashboard</Button>}
        <button className="cursor-pointer text-[11px] text-muted underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => setShowSql(!showSql)}>
          {showSql ? 'Hide SQL' : 'Show SQL'}
        </button>
        <SentPrompts.Toggle run={a.id} open={showPrompt} onToggle={() => setShowPrompt(!showPrompt)} />
        <span className="ml-auto text-[10px] text-muted" title={a.forecast ? 'The SQL only read the past values. The model runner on this computer predicted the rest.' : 'Read-only; only the loaded tables; checked by the SQL guard before it ran'}>{a.forecast ? 'By your model runner' : 'Read-only query'}</span>
      </div>
      {showPrompt && <SentPrompts.List run={a.id} className="mt-2" />}
    </div>
  );
}

export type RunItem = Extract<ChatItem, { kind: 'run' }>;

/** A prompt the model worked on: progress, what it called, its reply, and any Proposal. */
/** A message whose change was reverted: the "Undo reverts it." hint no longer applies. */
export const withoutUndoHint = (text: string) => text.replace(/\s*Undo reverts it\.\s*/g, ' ').trim();

/** Why something didn't work, in the exact words: written for a model or by a server, so it waits to be opened. */
export function Why({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <details className="group/why mt-1 text-[12px] text-muted">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 hover:text-ink-2"><span aria-hidden className="transition-transform duration-150 group-open/why:rotate-90">▸</span>Why</summary>
      <p className="mt-1 whitespace-pre-wrap break-words border-l border-line pl-3 leading-5">{text}</p>
    </details>
  );
}

/** After the model failed: ask the same again, or choose another model. Only under the newest reply, since asking again comes last. */
export function TryAgain({ item, onRetry }: { /** The ID of its line in the conversation. */ item: string; onRetry: () => Promise<unknown> }) {
  const newest = useApp((s) => { const c = s.chat.find((x) => x.id === item); return !!c && inTalk(s.chat, c.talk ?? 'explore').at(-1)?.id === item; });
  const working = useApp(isWorking);
  if (!newest) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <Button size="sm" disabled={working} onClick={() => void onRetry()}>Retry</Button>
      <Button size="sm" variant="ghost" onClick={() => useApp.setState({ settingsOpen: true })}>Model settings</Button>
    </div>
  );
}

/** Under a result over time whose newest periods haven't had time to fill in. The app says it: a model may forget to. */
export function Maturing({ sql, rows, columns, className }: { sql: string; rows?: Row[]; columns?: string[]; className?: string }) {
  const pack = usePack();
  const brief = useApp((s) => s.history.present.brief);
  const text = useMemo(() => maturingNote(sql, rows ?? [], columns ?? [], pack.measures(brief)), [sql, rows, columns, pack, brief]);
  return text ? <p className={cx('mt-1 text-[12px] leading-[1.4] text-muted', className)}>{text}</p> : null;
}

export function UndoneMark() {
  return <span className="ml-1.5 rounded border border-line px-1 py-px text-[10px] text-muted" title="This change was reverted with Undo">Undone</span>;
}

function RunCard({ item: c, compact = false }: { item: RunItem; /** Only the reply: its steps are one click away. */ compact?: boolean }) {
  const [details, setDetails] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const changed = c.calls.filter((x) => x.tool !== 'tools.search');
  const done = changed.filter((x) => x.ok && !x.note).length;
  // Every tool the reply used, always visible: what the model did is never hidden.
  const trail = c.calls.length > 0 && (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {(!compact || details) && c.calls.map((x, i) => (
        <span key={i} title={x.label ?? x.tool} className={cx('rounded border px-1.5 py-px font-mono text-[10px]', !x.ok ? 'border-bad/40 text-bad' : x.note ? 'border-line text-muted line-through' : 'border-line text-ink-2')}>
          {x.tool}
        </span>
      ))}
      <button className="cursor-pointer text-[10px] text-muted underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => setDetails(!details)} aria-expanded={details}>
        {details ? 'Hide details' : compact ? `${done || changed.length} step${(done || changed.length) === 1 ? '' : 's'}` : 'Details'}
      </button>
      {(!compact || details) && <SentPrompts.Toggle run={c.id} open={showPrompt} onToggle={() => setShowPrompt(!showPrompt)} />}
    </div>
  );
  return (
    <div className={cx(compact ? 'text-[13px] leading-5' : 'text-xs leading-relaxed', c.status === 'error' ? 'rounded-lg bg-bad-soft px-3 py-2' : compact ? '' : c.status === 'proposed' ? 'rounded-lg border border-line bg-panel px-3 py-2' : 'px-1')}>
      {c.status === 'running' ? (
        <div className="flex items-center gap-2 text-ink-2">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-ink-2 border-t-transparent" />
          {c.step === 0 ? 'Thinking…' : `Working… ${done} change${done === 1 ? '' : 's'} so far`}
        </div>
      ) : (
        <p className={cx(c.status === 'error' ? 'text-bad' : c.undone ? 'text-muted' : 'text-ink', !details && 'line-clamp-3')}>
          {c.undone ? withoutUndoHint(c.message ?? '') : c.message}{c.undone && <UndoneMark />}
        </p>
      )}
      {c.retry && <TryAgain item={c.id} onRetry={() => retry(c.id)} />}
      {c.status !== 'running' && <Why text={c.why} />}
      {c.status !== 'running' && <Thoughts run={c.id} className="mt-1.5" />}
      {trail}
      {/* A run that failed before any Tool call has no trail; its prompt still shows. */}
      {c.calls.length === 0 && c.status !== 'running' && (
        <div className="mt-1.5"><SentPrompts.Toggle run={c.id} open={showPrompt} onToggle={() => setShowPrompt(!showPrompt)} /></div>
      )}
      {showPrompt && <SentPrompts.List run={c.id} className="mt-1.5" />}
      {c.proposal && c.status !== 'running' && c.status !== 'done' && <Proposal item={c} />}
      {details && (
        <ul className="mt-1.5 space-y-1.5 border-t border-line pt-1.5 text-[11px]">
          {c.calls.map((x, i) => (
            <li key={i} className={!x.ok ? 'text-bad' : x.note ? 'text-muted' : 'text-ink-2'}>
              <span className="font-mono text-[10px] text-muted">{x.tool}</span> {x.label ?? ''}{x.note && ` (${x.note})`}
              {x.sql && <SqlBlock sql={x.sql} className="mt-1" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const fmtHeadline = (v: number, unit: string) => (!Number.isFinite(v) ? '–' : unit === '%' ? `${v.toFixed(2)}%` : readable(Math.round(v)));

/** A file an agent opened from a link, or wants to. The whole link shows, since opening it contacts that website. */
export function OpenCard({ item: c }: { item: Extract<ChatItem, { kind: 'open' }> }) {
  const file = <><b className="font-medium">{c.name}</b> from {c.from}</>;
  return (
    <div className={cx('text-xs leading-relaxed', c.status === 'waiting' ? 'rounded-lg border border-line bg-panel px-3 py-2' : c.status === 'failed' ? 'rounded-lg bg-bad-soft px-3 py-2' : 'px-1')}>
      <p>
        {c.status === 'waiting' ? <>{c.by} asks to open {file}.</> : c.status === 'opened' ? <>{c.by} opened {file}.</> : c.status === 'declined' ? <span className="text-muted">You kept this file open. {c.by} had asked for {file}.</span> : <>{c.by} couldn't open {file}. <span className="text-bad">{c.problem}</span></>}
      </p>
      <p className="mt-0.5 break-all font-mono text-[10px] text-muted">{c.link}</p>
      {c.status === 'waiting' && (
        <div className="mt-2 flex items-center gap-1.5">
          <span className="flex-1 text-[11px] text-warn">It replaces this dashboard, and Undo can't bring it back.</span>
          <Button size="sm" variant="primary" onClick={() => void answerOpen(c, true)}>Replace and open</Button>
          <Button size="sm" variant="ghost" onClick={() => void answerOpen(c, false)}>Keep this one</Button>
        </div>
      )}
    </div>
  );
}

/** The changes a run would make, each with a box to leave it out. Applying them is the person's own action. */
export function Proposal({ item: c }: { item: RunItem }) {
  const items = c.proposal ?? [];
  // What is left out, not what is kept: an agent can add to its Proposal while it waits.
  const [left, setLeft] = useState<string[]>([]);
  const chosen = items.map((x) => x.id).filter((id) => !left.includes(id));
  const open = c.status === 'proposed';
  const toggle = (id: string) => setLeft((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  const meaning = items.some((x) => x.effect === 'meaning');
  return (
    <div className="mt-2 space-y-1.5">
      <ul className="space-y-1">
        {items.map((x) => (
          <li key={x.id} className={cx('rounded border px-2 py-1.5', x.effect === 'meaning' ? 'border-warn/40 bg-panel' : 'border-line bg-panel', !open && !(c.applied ?? []).includes(x.id) && 'opacity-50')}>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" className="mt-0.5" disabled={!open} checked={open ? chosen.includes(x.id) : (c.applied ?? []).includes(x.id)} onChange={() => toggle(x.id)} />
              <span className="flex-1">
                {x.label}
                {x.effect === 'meaning' && <span className="ml-1 text-[10px] font-medium uppercase text-warn">changes numbers</span>}
                {x.headline && (
                  <span className="mt-0.5 block text-[11px] text-ink-2">
                    {x.headline.metric}: {fmtHeadline(x.headline.before, x.headline.unit)} → <b>{fmtHeadline(x.headline.after, x.headline.unit)}</b>
                    {x.headline.before === x.headline.after && ' (the headline number stays the same; charts regroup)'}
                  </span>
                )}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {open ? (
        <div className="flex items-center gap-1.5">
          <span className="flex-1 text-[11px] text-warn">{meaning ? 'Applying confirms the definitions you keep.' : 'Question mode asks before changing the dashboard.'}</span>
          <Button size="sm" variant="primary" disabled={!chosen.length} onClick={() => void approve(c.id, chosen)}>Apply {chosen.length < items.length ? `${chosen.length} of ${items.length}` : ''}</Button>
          <Button size="sm" variant="ghost" onClick={() => discard(c.id)}>Discard</Button>
        </div>
      ) : (
        <p className="text-[11px] text-muted">{c.status === 'applied' ? 'Applied. Undo reverts it.' : 'Not applied.'}</p>
      )}
    </div>
  );
}

/** The model requests made for one run or answer, read from the Logs. */
const useSent = (run: string) => {
  const entries = useLog((s) => s.entries);
  return useMemo(() => entries.filter((e) => e.kind === 'model' && e.run === run), [entries, run]);
};

/** @guide prompts 25 See how it got there
 * Models that think before they answer, such as Qwen or DeepSeek, show it under their reply: open **Thinking** to read it, with how long it took. A model that doesn't think shows nothing. The [[Show logs]] panel has the thinking for every model call, including drafting the Brief.
 */

/** What the model thought on the way to one reply, folded away. Nothing at all when it didn't think. */
export function Thoughts({ run, className }: { run: string; className?: string }) {
  const sent = useSent(run);
  const thought = sent.filter((e) => e.thinking);
  if (thought.length === 0) return null;
  if (thought.length === 1) return <div className={className}><ThinkingBlock thinking={thought[0].thinking!} /></div>;
  const timed = thought.filter((e) => e.thinking!.ms != null);
  const ms = timed.reduce((n, e) => n + e.thinking!.ms!, 0);
  const tokens = thought.reduce((n, e) => n + (e.thinking!.tokens ?? 0), 0);
  return (
    <details className={cx('rounded border border-line/70 bg-faint/60', className)}>
      <summary className="cursor-pointer px-2 py-1 text-[11px] text-ink-2">
        {['Thinking', `${thought.length} calls`, timed.length && `${timed.length < thought.length ? 'at least ' : ''}${ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`}`, tokens && `${tokens.toLocaleString('en-US')} tokens`].filter(Boolean).join(' · ')}
      </summary>
      <div className="space-y-1.5 border-t border-line/70 p-1.5">
        {thought.map((e) => (
          <div key={e.id}>
            <div className="mb-0.5 text-[10px] text-muted">{e.source.replace(/:.*$/, '')}</div>
            <ThinkingBlock thinking={e.thinking!} open />
          </div>
        ))}
      </div>
    </details>
  );
}

/** What was sent to the model for one reply, and what came back: the prompt behind the answer. */
export function SentPrompts({ run, className }: { run: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <SentPrompts.Toggle run={run} open={open} onToggle={() => setOpen(!open)} />
      {open && <SentPrompts.List run={run} className="mt-1.5" />}
    </div>
  );
}

SentPrompts.Toggle = function Toggle({ run, open, onToggle }: { run: string; open: boolean; onToggle: () => void }) {
  const sent = useSent(run);
  const usage = useMemo(() => usageOf(sent), [sent]);
  if (sent.length === 0) return null;
  const words = usage && usageWords(usage);
  return (
    <>
      <button
        className="cursor-pointer text-[10px] text-muted underline decoration-dotted underline-offset-2 hover:text-ink"
        onClick={onToggle}
        aria-expanded={open}
        title="Exactly what DataPier sent to the model for this reply, and what came back"
      >
        {open ? 'Hide prompt' : sent.length > 1 ? `Prompt (${sent.length} calls)` : 'Prompt'}
      </button>
      {words && <span className="text-[10px] tabular-nums text-muted" title={words.long}>{words.short}</span>}
    </>
  );
};

SentPrompts.List = function List({ run, className }: { run: string; className?: string }) {
  const sent = useSent(run);
  const [shown, setShown] = useState(() => sent.length - 1);
  const e = sent[Math.min(shown, sent.length - 1)];
  if (!e) return null;
  return (
    <div className={cx('max-h-[60vh] space-y-2 overflow-auto rounded-lg border border-line bg-panel p-2 text-xs', className)}>
      {sent.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {sent.map((x, i) => (
            <button
              key={x.id}
              onClick={() => setShown(i)}
              title={[x.source, ...(usageOf([x]) ? [usageWords(usageOf([x])!).short] : [])].join(' · ')}
              className={cx('cursor-pointer rounded border px-1.5 py-px text-[10px]', x === e ? 'border-accent bg-accent-soft text-accent' : 'border-line text-ink-2 hover:bg-wash', x.status === 'error' && 'text-bad')}
            >
              {i + 1}. {x.source.replace(/:.*$/, '')}
            </button>
          ))}
        </div>
      )}
      {e.error && <p className="rounded bg-bad-soft px-2 py-1 text-bad">{e.error}</p>}
      {e.status === 'pending' && <p className="text-muted">Waiting for the model…</p>}
      <ModelDetail e={e} />
    </div>
  );
};
