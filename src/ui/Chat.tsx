// The conversation: each kind of item, shown compact above the prompt bar or in full in the history drawer.
import { useEffect, useMemo, useRef, useState } from 'react';
import { answerTileId, ask, useApp, useTiles, type Answer, type ChatItem } from '../app/store';
import { run } from '../tools';
import { approve, choose, discard } from '../app/prompt';
import { pickQuestions } from '../core/questions';
import type { BriefField } from '../core/types';
import { AutoChart, ImpactBars } from './Charts';
import { Button, cx, StatusBadge, Tag } from './primitives';

/** One conversation item. `compact` is the version shown above the prompt bar. */
export function ChatItemView({ item: c, compact = false }: { item: ChatItem; compact?: boolean }) {
  const answers = useApp((s) => s.answers);
  if (c.kind === 'note') return <p className={cx('px-1 text-xs leading-relaxed text-ink-2', compact && 'line-clamp-3')}>{c.text}</p>;
  if (c.kind === 'user') return <p className="ml-10 rounded-lg bg-[#efeee9] px-3 py-2 text-[12.5px] leading-relaxed text-ink">{c.text}</p>;
  if (c.kind === 'run') return <RunCard item={c} />;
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
  return <AnswerCard answer={answers[c.answerId]} />;
}

/** The whole conversation, on demand: a panel that slides over the right edge. */
export function HistoryDrawer() {
  const open = useApp((s) => s.historyOpen);
  const chat = useApp((s) => s.chat);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) end.current?.scrollIntoView({ block: 'end' });
  }, [open, chat.length]);
  if (!open) return null;
  // Docked beside the canvas, not over it: the canvas and its prompt bar make room.
  return (
    <aside className="flex w-[340px] shrink-0 flex-col border-l border-line bg-panel">
      <header className="flex items-center justify-between px-4 pb-1 pt-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Conversation</h2>
        <button className="cursor-pointer px-1 text-muted hover:text-ink" aria-label="Close conversation" onClick={() => useApp.setState({ historyOpen: false })}>✕</button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-6 pt-2">
        {chat.length === 0 && <p className="text-xs text-muted">Nothing yet.</p>}
        {chat.map((c) => <ChatItemView key={c.id} item={c} />)}
        <div ref={end} />
      </div>
    </aside>
  );
}

/** Before the build: the few questions that change the numbers most, in the main area. */
export function PreBuildQuestions() {
  const brief = useApp((s) => s.history.present.brief);
  const mode = useApp((s) => s.mode);
  const skipped = useApp((s) => s.skipped);
  const qs = useMemo(() => pickQuestions(brief, mode, new Set(skipped)), [brief, mode, skipped]);
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{qs.length ? `Before I build: ${qs.length} question${qs.length > 1 ? 's' : ''}` : 'Ready to build'}</h2>
          <p className="mt-0.5 text-xs text-ink-2">Each one changes the numbers. Skipped answers stay marked as assumptions.</p>
        </div>
        <Button size="sm" variant={qs.length ? 'ghost' : 'primary'} onClick={() => void run('questions.buildWithAssumptions', {})}>
          {qs.length ? 'Skip, build with assumptions' : 'Build the dashboard'}
        </Button>
      </div>
      {qs.map((q, i) => <QuestionCard key={q.id} field={q} n={i + 1} />)}
    </div>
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
            {f.impact.metric}, under each choice. They differ by <b className="text-ink">{f.impact.unit === '%' ? `${f.impact.spread.toFixed(2)} points` : Math.round(f.impact.spread).toLocaleString('en-US')}</b>.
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

function AnswerCard({ answer: a }: { answer: Answer }) {
  const tiles = useTiles();
  if (!a) return null;
  const pinned = tiles.some((t) => t.id === answerTileId(a.id));
  if (a.status === 'thinking') {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-line p-3 text-xs text-ink-2">
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" /> Writing SQL and checking it…
      </div>
    );
  }
  if (a.status === 'error') return <p className="rounded-lg bg-bad-soft p-3 text-xs text-bad">{a.error}</p>;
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
        <Tag tone={pinned ? 'accent' : 'warn'}>{pinned ? 'Pinned' : 'Temporary'}</Tag>
      </div>
      <div className="mt-2"><AutoChart rows={a.rows!} columns={a.columns!} kind={plan.chart} height={150} /></div>
      {plan.explanation && <p className="mt-1 text-xs text-ink-2">{plan.explanation}</p>}
      {a.uses && a.uses.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {a.uses.map((u) => <Tag key={u.id} tone={u.status === 'confirmed' ? 'accent' : 'warn'}>{u.label}: {u.value} ({u.status})</Tag>)}
        </div>
      )}
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-ink-2">How I got this</summary>
        <pre className="mt-1.5 overflow-x-auto rounded bg-[#f6f5f1] p-2 font-mono text-[11px] leading-relaxed">{plan.sql}</pre>
        <p className="mt-1 text-[11px] text-muted">Checked by the SQL guard (read-only, loaded tables only) before it ran.</p>
      </details>
      {!pinned && <Button size="sm" className="mt-2" onClick={() => void run('layout.pinAnswer', { answer: a.id })}>Pin to dashboard</Button>}
    </div>
  );
}

type RunItem = Extract<ChatItem, { kind: 'run' }>;

/** A prompt the model worked on: progress, what it called, its reply, and any Proposal. */
function RunCard({ item: c }: { item: RunItem }) {
  const [details, setDetails] = useState(false);
  const changed = c.calls.filter((x) => x.tool !== 'tools.search');
  const done = changed.filter((x) => x.ok && !x.note).length;
  return (
    <div className={cx('text-xs leading-relaxed', c.status === 'error' ? 'rounded-lg bg-bad-soft px-3 py-2' : c.status === 'proposed' ? 'rounded-lg border border-line bg-panel px-3 py-2' : 'px-1')}>
      {c.status === 'running' ? (
        <div className="flex items-center gap-2 text-ink-2">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-ink-2 border-t-transparent" />
          {c.step === 0 ? 'Thinking…' : `Working… ${done} change${done === 1 ? '' : 's'} so far`}
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <p className={cx('flex-1', c.status === 'error' ? 'text-bad' : 'text-ink', !details && 'line-clamp-2')}>{c.message}</p>
          {c.calls.length > 0 && (
            <button className="shrink-0 cursor-pointer text-[11px] text-muted underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => setDetails(!details)} aria-expanded={details}>
              {details ? 'Hide' : 'Details'}
            </button>
          )}
        </div>
      )}
      {c.proposal && c.status !== 'running' && c.status !== 'done' && <Proposal item={c} />}
      {details && (
        <ul className="mt-1.5 space-y-0.5 border-t border-line pt-1.5 text-[11px]">
          {c.calls.map((x, i) => <li key={i} className={!x.ok ? 'text-bad' : x.note ? 'text-muted' : 'text-ink-2'} title={x.tool}>{!x.ok ? '✕' : x.note ? '–' : '✓'} {x.label ?? x.tool}{x.note && ` (${x.note})`}</li>)}
        </ul>
      )}
    </div>
  );
}

const fmtHeadline = (v: number, unit: string) => (!Number.isFinite(v) ? '–' : unit === '%' ? `${v.toFixed(2)}%` : Math.round(v).toLocaleString('en-US'));

/** The changes a run would make, each with a box to leave it out. Applying them is the person's own action. */
function Proposal({ item: c }: { item: RunItem }) {
  const items = c.proposal ?? [];
  const [chosen, setChosen] = useState<string[]>(() => items.map((x) => x.id));
  const open = c.status === 'proposed';
  const toggle = (id: string) => setChosen((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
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
          <span className="flex-1 text-[11px] text-warn">{meaning ? 'Applying confirms the Brief changes you keep.' : 'Question mode asks before changing the dashboard.'}</span>
          <Button size="sm" variant="primary" disabled={!chosen.length} onClick={() => void approve(c.id, chosen)}>Apply {chosen.length < items.length ? `${chosen.length} of ${items.length}` : ''}</Button>
          <Button size="sm" variant="ghost" onClick={() => discard(c.id)}>Discard</Button>
        </div>
      ) : (
        <p className="text-[11px] text-muted">{c.status === 'applied' ? 'Applied. Undo reverts it.' : 'Not applied.'}</p>
      )}
    </div>
  );
}
