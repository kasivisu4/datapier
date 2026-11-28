import { useEffect, useMemo, useRef, useState } from 'react';
import { answerTileId, ask, useApp, usePack, useTiles, type Answer } from '../app/store';
import { choose, prompt, run } from '../tools';
import { pickQuestions } from '../core/questions';
import type { BriefField } from '../core/types';
import { AutoChart, ImpactBars } from './Charts';
import { Button, StatusBadge, Tag } from './primitives';

export function Chat() {
  const brief = useApp((s) => s.history.present.brief);
  const mode = useApp((s) => s.mode);
  const skipped = useApp((s) => s.skipped);
  const built = useApp((s) => s.built);
  const chat = useApp((s) => s.chat);
  const answers = useApp((s) => s.answers);
  const llmStatus = useApp((s) => s.llmStatus);
  const pack = usePack();
  const suggested = useMemo(() => pack.suggestedQuestions(brief), [pack, brief]);
  const qs = useMemo(() => (built ? [] : pickQuestions(brief, mode, new Set(skipped))), [brief, mode, skipped, built]);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const busy = Object.values(answers).some((a) => a.status === 'thinking');

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.length, answers, qs.length]);

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {chat.map((c) =>
          c.kind === 'note' ? (
            <p key={c.id} className="rounded-md bg-[#f6f5f1] px-3 py-2 text-xs text-ink-2">{c.text}</p>
          ) : c.kind === 'user' ? (
            <p key={c.id} className="ml-8 rounded-md bg-accent px-3 py-2 text-xs text-white">{c.text}</p>
          ) : c.kind === 'choice' ? (
            <div key={c.id} className="rounded-lg border border-line p-3">
              <p className="text-xs font-medium">{c.text}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {c.options.map((o) => (
                  <Button key={o.label} size="sm" variant={c.chosen === o.label ? 'primary' : 'default'} disabled={!!c.chosen} onClick={() => void choose(c.id, o.label)}>{o.label}</Button>
                ))}
              </div>
            </div>
          ) : (
            <AnswerCard key={c.id} answer={answers[c.answerId]} />
          ),
        )}

        {qs.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold">{mode === 'grill' ? `${qs.length} questions` : `Before I build: ${qs.length} question${qs.length > 1 ? 's' : ''}`}</h3>
              <Button size="sm" variant="ghost" onClick={() => void run('questions.buildWithAssumptions', {})}>Skip, use assumptions</Button>
            </div>
            {qs.map((q, i) => <QuestionCard key={q.id} field={q} n={i + 1} />)}
          </div>
        )}
        <div ref={end} />
      </div>

      {built && (
        <div className="border-t border-line p-3">
          <div className="mb-2 flex flex-wrap gap-1.5">
            {suggested.map((s) => (
              <button key={s} disabled={busy} onClick={() => void ask(s)} className="cursor-pointer rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 hover:border-accent hover:text-accent disabled:opacity-50">
                {s}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              void prompt(text.trim());
              setText('');
            }}
            className="flex gap-2"
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={llmStatus === 'ok' ? 'Ask, or change a chart: "top 10", "log scale"…' : 'Change a chart: "top 10", "log scale"…'}
              className="h-8 flex-1 rounded-md border border-line px-2.5 text-[13px] outline-none focus:border-accent"
            />
            <Button type="submit" variant="primary" disabled={busy || !text.trim()}>Send</Button>
          </form>
          <p className="mt-1.5 text-[11px] text-muted">Changes to charts apply now and can be undone. Answers are temporary until you pin them.{llmStatus !== 'ok' && ' Questions need a model.'}</p>
        </div>
      )}
    </div>
  );
}

function QuestionCard({ field: f, n }: { field: BriefField; n: number }) {
  const labels = Object.fromEntries(f.options.map((o) => [o.id, o.label]));
  return (
    <div className="rounded-lg border border-line p-3">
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
    <div className="rounded-lg border border-line p-3">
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
