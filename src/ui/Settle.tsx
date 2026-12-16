import { useMemo, useState } from 'react';
import { useApp, usePack } from '../app/store';
import { run } from '../tools';
import { pickQuestions, MODES } from '../core/questions';
import { optionLabel } from '../core/brief';
import type { BriefField, QuestionMode } from '../core/types';
import { redraftChanges } from '../core/brief';
import { Button, cx } from './primitives';
import { readable } from '../core/number';

/** Settle column: the Brief edited down to decisions an analyst must make. Confirm is person-only. */
export function SettleColumn() {
  const brief = useApp((s) => s.history.present.brief);
  const mode = useApp((s) => s.mode);
  const skipped = useApp((s) => s.skipped);
  const checks = useApp((s) => s.checks);
  const focus = useApp((s) => s.settleFocus);
  const draft = useApp((s) => s.draft);
  const [passedOpen, setPassedOpen] = useState(false);
  const [restOpen, setRestOpen] = useState(false);

  const qs = useMemo(() => pickQuestions(brief, mode, new Set(skipped)), [brief, mode, skipped]);
  const focusedId = focus && qs.some((q) => q.id === focus) ? focus : qs[0]?.id ?? null;
  const rest = brief.order
    .map((id) => brief.fields[id])
    .filter((f) => f.status !== 'confirmed' && !qs.some((q) => q.id === f.id));

  const failed = checks.filter((c) => c.status === 'failed');
  const passed = checks.filter((c) => c.status === 'passed');
  const unchecked = checks.filter((c) => c.status === 'unchecked');

  const draftChanges = draft?.status === 'ready' ? redraftChanges(brief, draft.fields) : [];

  return (
    <aside className="rounded-[6px] border border-line bg-panel p-3" aria-label="Brief">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-[16px] font-semibold">Brief</h2>
        <div role="radiogroup" aria-label="Question mode" className="flex gap-2.5 text-[13px] text-muted">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              title={m.title}
              onClick={() => void run('questions.setMode', { mode: m.id as QuestionMode })}
              className={cx('cursor-pointer', mode === m.id ? 'font-medium text-ink' : 'hover:text-ink')}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mb-2.5 text-[13px] text-muted">What the numbers mean</p>
      <p className="mb-3.5 text-[12px] text-muted">Picture changes apply. Meaning changes wait.</p>

      {draftChanges.length > 0 && draft?.status === 'ready' && (
        <div className="mb-3 border-t border-line pt-2 text-[13px]">
          <p className="text-ink-2">A model drafted different definitions. <button type="button" className="cursor-pointer font-medium text-ink underline underline-offset-2" onClick={() => { /* review inline */ }}>Review</button>.</p>
          <div className="mt-2 flex gap-3">
            <Button size="sm" variant="primary" onClick={() => void run('brief.useDraft', {})}>Use them</Button>
            <button type="button" className="cursor-pointer text-[13px] text-muted underline underline-offset-2" onClick={() => void run('brief.keep', {})}>Keep mine</button>
          </div>
        </div>
      )}

      {failed.map((c) => (
        <div key={c.id} className="border-t border-line py-2">
          <div className="text-[14px] font-medium">
            <span className="mr-1.5 font-medium text-bad">Failed</span>
            {c.label}
          </div>
          {c.detail && <p className="mt-1 max-w-[68ch] text-[13px] text-ink-2">{c.detail}</p>}
        </div>
      ))}
      {unchecked.length > 0 && (
        <div className="border-t border-line py-2 text-[13px] text-muted">{unchecked.length} not run</div>
      )}
      {passed.length > 0 && (
        <button type="button" className="w-full border-t border-line py-2 text-left text-[13px] text-muted hover:text-ink" onClick={() => setPassedOpen(!passedOpen)}>
          {passed.length} passed
        </button>
      )}
      {passedOpen && passed.map((c) => (
        <div key={c.id} className="pb-2 text-[13px] text-ink-2">
          <span className="font-medium text-good">Passed</span> {c.label}{c.detail ? ` — ${c.detail}` : ''}
        </div>
      ))}

      {qs.map((f) => (
        <Decision
          key={f.id}
          field={f}
          focused={f.id === focusedId}
          onFocus={() => useApp.setState({ settleFocus: f.id })}
        />
      ))}

      {rest.length > 0 && (
        <button
          type="button"
          className="w-full border-t border-line py-2 text-left text-[13px] text-muted"
          onClick={() => setRestOpen(!restOpen)}
        >
          <span className="font-medium text-warn">{rest.length} still assumed</span>
          {' — column roles and further settings'}
        </button>
      )}
      {restOpen && (
        <ul className="space-y-1 pb-2 text-[12px] text-ink-2">
          {rest.map((f) => (
            <li key={f.id} className="flex justify-between gap-2">
              <span>{f.label}</span>
              <span className={f.status === 'assumed' ? 'text-warn' : 'text-muted'}>{f.status === 'open' ? 'Open' : 'Assumed'}</span>
            </li>
          ))}
        </ul>
      )}

      {qs.length > 0 && (
        <p className="mt-2.5 border-t border-line pt-2">
          <button type="button" className="cursor-pointer text-[13px] text-muted hover:text-ink" onClick={() => void run('questions.skipAll', {})}>
            Skip all
          </button>
        </p>
      )}
    </aside>
  );
}

function Decision({ field: f, focused, onFocus }: { field: BriefField; focused: boolean; onFocus: () => void }) {
  if (!focused) {
    return (
      <div className="flex items-baseline justify-between gap-2 border-t border-line py-2">
        <button type="button" className="cursor-pointer text-[13px] text-ink-2 hover:text-ink" onClick={onFocus}>
          {f.label}
        </button>
        {f.status === 'assumed' && (
          <button
            type="button"
            className="cursor-pointer text-[13px] text-muted underline underline-offset-2 hover:text-ink"
            onClick={() => { onFocus(); void run('brief.confirm', { field: f.id }); }}
          >
            Confirm
          </button>
        )}
      </div>
    );
  }

  const current = f.value;
  const impact = f.impact;
  const curVal = current && impact ? impact.values[current] : null;

  return (
    <div className="border-t border-line py-2.5">
      <p className="mb-1 text-[14px] font-medium">{f.label}</p>
      <p className="mb-2 text-[12px] text-muted">
        {f.status === 'assumed' && <span className="font-medium text-warn">Assumed</span>}
        {f.status === 'open' && <span className="text-ink-2">Open</span>}
        {f.status !== 'confirmed' && <> · {optionLabel(f)}</>}
      </p>
      <div className="mb-2 flex flex-col gap-0.5">
        {f.options.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => void run('brief.set', { field: f.id, value: o.id })}
            className={cx(
              'flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left text-[13px]',
              o.id === current ? 'bg-wash' : 'hover:bg-wash/60',
            )}
          >
            <span
              aria-hidden
              className={cx(
                'h-3 w-3 shrink-0 rounded-full border-[1.5px]',
                o.id === current ? 'border-ink bg-ink' : 'border-edge',
              )}
              style={o.id === current ? { boxShadow: 'inset 0 0 0 2px var(--color-panel)' } : undefined}
            />
            {o.label}
          </button>
        ))}
      </div>
      {impact && curVal != null && (
        <div className="mb-2 rounded bg-warn-soft px-2 py-1.5 text-[12px] text-ink-2">
          {impact.metric} · {fmtImpact(curVal, impact.unit)}
          {current && Object.keys(impact.values).length > 1 && (
            <> with this choice</>
          )}
        </div>
      )}
      <div className="flex items-center gap-3">
        {f.status === 'assumed' && (
          <Button size="sm" variant="primary" onClick={() => void run('brief.confirm', { field: f.id })}>
            Confirm
          </Button>
        )}
        <button type="button" className="cursor-pointer text-[13px] text-muted hover:text-ink" onClick={() => void run('questions.skip', { field: f.id })}>
          Skip
        </button>
      </div>
    </div>
  );
}

function fmtImpact(v: number, unit: string) {
  if (unit === '%') return `${v.toFixed(2)}%`;
  if (unit === '$') return readable(v);
  return readable(Math.round(v));
}

/** One-line tally under the mast once Settle collapses. */
export function SettleTally({ onOpen }: { onOpen: () => void }) {
  const brief = useApp((s) => s.history.present.brief);
  const checks = useApp((s) => s.checks);
  const assumed = brief.order.map((id) => brief.fields[id]).filter((f) => f.status === 'assumed').length;
  const failed = checks.filter((c) => c.status === 'failed').length;
  const passed = checks.filter((c) => c.status === 'passed').length;
  if (assumed === 0 && failed === 0) {
    return (
      <p className="mb-3 text-[13px] text-muted">
        Definitions confirmed
        {passed > 0 ? ` · ${passed} passed` : ''}
      </p>
    );
  }
  return (
    <button type="button" onClick={onOpen} className="mb-3 cursor-pointer text-left text-[13px]">
      {assumed > 0 && <span className="font-medium text-warn">{assumed} still assumed</span>}
      {assumed > 0 && failed > 0 && ' · '}
      {failed > 0 && <span className="font-medium text-bad">{failed} failed</span>}
      {passed > 0 && <span className="text-muted"> · {passed} passed</span>}
    </button>
  );
}
