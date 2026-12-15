import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clearLog, useLog, type LogEntry, type LogKind, type Thinking } from '../app/log';
import { splitThinking } from '../llm/thinking';
import { ResultTable } from './Charts';
import { Button, cx } from './primitives';

const KINDS: { id: LogKind | 'all'; label: string; hint: string }[] = [
  { id: 'all', label: 'All', hint: 'Everything' },
  { id: 'model', label: 'Model', hint: 'Requests to the model server and its replies' },
  { id: 'sql', label: 'SQL', hint: 'Queries DataPier ran in DuckDB' },
  { id: 'guard', label: 'Guard', hint: 'SQL from you or the model, and whether the guard allowed it' },
  { id: 'chart', label: 'Charts', hint: 'Queries Mosaic ran to draw and filter charts' },
  { id: 'brief', label: 'Brief', hint: 'Every change to the Brief' },
  { id: 'tool', label: 'Tools', hint: 'Every action you or the model took, with its arguments' },
];

const KIND_STYLE: Record<LogKind, string> = {
  model: 'bg-aside-soft text-aside',
  sql: 'bg-accent-soft text-accent',
  guard: 'bg-warn-soft text-warn',
  chart: 'bg-teal-soft text-teal',
  brief: 'bg-good-soft text-good',
  tool: 'bg-rust-soft text-rust',
  app: 'bg-wash text-ink-2',
};

const STATUS_STYLE = {
  pending: 'text-muted',
  ok: 'text-good',
  error: 'text-bad',
  blocked: 'text-bad',
};

export function LogsButton() {
  const open = useLog((s) => s.open);
  const count = useLog((s) => s.entries.length);
  const pending = useLog((s) => s.entries.some((e) => e.status === 'pending' && e.kind === 'model'));
  return (
    <button
      onClick={() => useLog.setState({ open: !open })}
      title="Show every request sent to the model and DuckDB (⌘/Ctrl + J)"
      className={cx('flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs', open ? 'border-accent bg-accent-soft text-accent' : 'border-line hover:bg-wash')}
    >
      {pending ? <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-aside border-t-transparent" /> : <span aria-hidden>≡</span>}
      Logs <span className="tabular-nums text-muted">{count}</span>
    </button>
  );
}

export function LogsDrawer() {
  const open = useLog((s) => s.open);
  const entries = useLog((s) => s.entries);
  const paused = useLog((s) => s.paused);
  const [kind, setKind] = useState<LogKind | 'all'>('all');
  const [search, setSearch] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [height, setHeight] = useState(() => Math.round(window.innerHeight * 0.45));
  const listRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        useLog.setState((s) => ({ open: !s.open }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: entries.length };
    for (const e of entries) c[e.kind] = (c[e.kind] ?? 0) + 1;
    return c;
  }, [entries]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) =>
      (kind === 'all' || e.kind === kind) &&
      (!errorsOnly || e.status === 'error' || e.status === 'blocked') &&
      (!q || `${e.source} ${e.title} ${JSON.stringify(e.request ?? '')}`.toLowerCase().includes(q)),
    );
  }, [entries, kind, search, errorsOnly]);

  // Keep the newest entry in view unless the user scrolled up.
  useEffect(() => {
    const el = listRef.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [shown.length, open]);

  if (!open) return null;
  const current = entries.find((e) => e.id === selected) ?? null;

  const startResize = (e: React.PointerEvent) => {
    const y0 = e.clientY, h0 = height;
    const move = (ev: PointerEvent) => setHeight(Math.min(window.innerHeight - 80, Math.max(160, h0 + (y0 - ev.clientY))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: `datapier-log-${new Date().toISOString().slice(0, 19)}.json` }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-label="Logs" className="flex shrink-0 flex-col border-t border-line bg-panel" style={{ height }}>
      <div onPointerDown={startResize} className="h-1.5 cursor-row-resize bg-wash hover:bg-accent/30" title="Drag to resize" />
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
        <span className="text-xs font-semibold">Logs</span>
        <div className="flex gap-1">
          {KINDS.map((k) => (
            <button key={k.id} title={k.hint} onClick={() => setKind(k.id)} className={cx('cursor-pointer rounded px-2 py-0.5 text-[11px]', kind === k.id ? 'bg-ink text-on-ink' : 'text-ink-2 hover:bg-wash')}>
              {k.label} <span className="opacity-60">{counts[k.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search source, title or request…" className="h-6 w-56 rounded border border-line px-2 text-[11px] outline-none focus:border-accent" />
        <label className="flex items-center gap-1 text-[11px] text-ink-2"><input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} /> Errors and blocks only</label>
        <div className="ml-auto flex items-center gap-1">
          <span className="mr-2 text-[10px] text-muted">In memory only. Never sent anywhere. API keys are not logged.</span>
          <Button size="sm" variant="ghost" onClick={() => useLog.setState({ paused: !paused })}>{paused ? '▶ Resume' : '❚❚ Pause'}</Button>
          <Button size="sm" variant="ghost" onClick={exportJson} disabled={!entries.length}>Export JSON</Button>
          <Button size="sm" variant="ghost" onClick={() => { clearLog(); setSelected(null); }}>Clear</Button>
          <button onClick={() => useLog.setState({ open: false })} className="cursor-pointer px-1.5 text-muted hover:text-ink" aria-label="Close logs">✕</button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div
          ref={listRef}
          onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
          className="min-h-0 overflow-y-auto border-r border-line"
        >
          {shown.length === 0 && <p className="p-4 text-xs text-muted">{paused ? 'Paused. New activity is not being recorded.' : 'Nothing yet. Load data or ask a question.'}</p>}
          <table className="w-full text-[11px]">
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} onClick={() => setSelected(e.id)} className={cx('cursor-pointer border-b border-line/60 align-top', selected === e.id ? 'bg-accent-soft' : 'hover:bg-faint')}>
                  <td className="whitespace-nowrap py-1 pl-3 pr-2 font-mono text-muted">{time(e.at)}</td>
                  <td className="pr-2"><span className={cx('rounded px-1.5 py-px text-[10px] font-medium', KIND_STYLE[e.kind])}>{e.kind}</span></td>
                  <td className="max-w-40 truncate pr-2 text-ink-2" title={e.source}>{e.source}</td>
                  <td className="max-w-0 w-full truncate pr-2 font-mono" title={e.title}>{e.title}</td>
                  <td className={cx('whitespace-nowrap pr-2 font-medium', STATUS_STYLE[e.status])}>
                    {e.status === 'pending' ? '…' : e.status}
                  </td>
                  <td className="whitespace-nowrap pr-3 text-right font-mono text-muted">{e.ms != null ? fmtMs(e.ms) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="min-h-0 overflow-y-auto p-3">{current ? <Detail e={current} /> : <p className="text-xs text-muted">Select a row to see exactly what was sent and what came back.</p>}</div>
      </div>
    </section>
  );
}

function Detail({ e }: { e: LogEntry }) {
  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cx('rounded px-1.5 py-px text-[10px] font-medium', KIND_STYLE[e.kind])}>{e.kind}</span>
        <span className="font-medium">{e.source}</span>
        <span className={STATUS_STYLE[e.status]}>{e.status}</span>
        {e.ms != null && <span className="text-muted">{fmtMs(e.ms)}</span>}
        <span className="text-muted">{new Date(e.at).toLocaleString()}</span>
      </div>
      {e.error && <p className="rounded bg-bad-soft px-2 py-1.5 text-bad">{e.error}</p>}
      {e.kind === 'model' ? <ModelDetail e={e} /> : e.kind === 'brief' ? <BriefDetail e={e} /> : e.kind === 'tool' ? <ToolDetail e={e} /> : <SqlDetail e={e} />}
    </div>
  );
}

interface ChatBody { model?: string; messages?: { role: string; content: string }[]; temperature?: number; response_format?: unknown }

export function ModelDetail({ e }: { e: LogEntry }) {
  const req = e.request as { method: string; url: string; body?: ChatBody };
  const res = e.response as { status: number; body: any } | undefined;
  const msg = res?.body?.choices?.[0]?.message;
  return (
    <>
      <Section title="Sent" copy={req}>
        <p className="font-mono text-[11px]">{req.method} {req.url}</p>
        {req.body?.model && <p className="mt-1 text-[11px] text-ink-2">model <b>{req.body.model}</b> · temperature {req.body.temperature}</p>}
        {req.body?.messages?.map((m, i) => (
          <div key={i} className="mt-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">{m.role}</div>
            <Pre>{m.content}</Pre>
          </div>
        ))}
        {req.body?.response_format != null && <Collapse label="Required reply format (JSON schema)"><Json value={req.body.response_format} /></Collapse>}
      </Section>
      {res && (
        <Section title={`Received · HTTP ${res.status}`} copy={res.body}>
          {msg ? (
            <>
              {e.thinking && <ThinkingBlock thinking={e.thinking} />}
              <div className={cx('text-[10px] font-semibold uppercase tracking-wide text-muted', e.thinking && 'mt-2')}>reply</div>
              <Pre>{tryPretty(splitThinking(msg).answer || msg.content)}</Pre>
              {res.body.usage && (
                <p className="mt-1 text-[11px] text-ink-2">
                  {res.body.usage.prompt_tokens} prompt tokens · {res.body.usage.completion_tokens} reply tokens · finish: {res.body.choices[0].finish_reason}
                </p>
              )}
              <Collapse label="Raw response"><Json value={res.body} /></Collapse>
            </>
          ) : <Json value={res.body} />}
        </Section>
      )}
    </>
  );
}

/** How long, and how much, a model thought: "Thinking · 4.2 s · 310 tokens". */
export const thinkingLabel = (t: Thinking) => ['Thinking', t.ms != null && fmtMs(t.ms), t.tokens != null && `${t.tokens.toLocaleString('en-US')} tokens`].filter(Boolean).join(' · ');

/** The model's thinking, folded away: it is how it got there, not what it answered. */
export function ThinkingBlock({ thinking, open = false }: { thinking: Thinking; open?: boolean }) {
  return (
    <details open={open} className="rounded border border-line/70 bg-faint/60">
      <summary className="cursor-pointer px-2 py-1 text-[11px] text-ink-2">{thinkingLabel(thinking)}</summary>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words border-t border-line/70 px-2 py-1.5 font-sans text-[11px] italic leading-relaxed text-ink-2">{thinking.text}</pre>
    </details>
  );
}

function ToolDetail({ e }: { e: LogEntry }) {
  return (
    <>
      <Section title={`Called by ${e.source}`} copy={e.request}><Json value={e.request ?? {}} /></Section>
      {e.response !== undefined && <Section title="Result" copy={e.response}><Json value={e.response} /></Section>}
    </>
  );
}

function SqlDetail({ e }: { e: LogEntry }) {
  const req = e.request as { sql?: string; type?: string; allowedTables?: string[] } | undefined;
  const res = e.response as Record<string, any> | undefined;
  return (
    <>
      <Section title="Sent" copy={req?.sql}>
        {req?.allowedTables && <p className="mb-1 text-[11px] text-ink-2">May read: {req.allowedTables.join(', ')}</p>}
        <Pre>{req?.sql}</Pre>
      </Section>
      {res && (
        <Section title="Received" copy={res}>
          {res.verdict && (
            <p className={cx('mb-2 font-medium', res.verdict === 'allowed' ? 'text-good' : 'text-bad')}>
              {res.verdict === 'allowed' ? '✓ Allowed' : `✕ ${res.verdict === 'blocked' ? 'Blocked' : 'Syntax error'}`} at the {res.stage}{res.reason ? `: ${res.reason}` : ''}
            </p>
          )}
          {res.rowCount != null && <p className="mb-1 text-[11px] text-ink-2">{res.rowCount.toLocaleString()} rows · {res.columns?.join(', ')}</p>}
          {res.firstRows?.length > 0 && <ResultTable rows={res.firstRows} columns={Object.keys(res.firstRows[0])} max={20} />}
          {res.arrowBytes != null && <p className="text-[11px] text-ink-2">{res.arrowBytes.toLocaleString()} bytes of Arrow data sent to the chart</p>}
          {res.parsedTree && <Collapse label="Parsed SQL tree (what the guard checked)"><Json value={res.parsedTree} /></Collapse>}
        </Section>
      )}
    </>
  );
}

function BriefDetail({ e }: { e: LogEntry }) {
  const res = e.response as { changed: { id: string; from: { value: unknown; status: string } | null; to: { value: unknown; status: string } }[] };
  return (
    <>
      <Section title="Action" copy={e.request}><Json value={e.request} /></Section>
      <Section title="Fields changed">
        {res.changed.length === 0 ? <p className="text-muted">Nothing changed.</p> : (
          <table className="w-full text-[11px]">
            <tbody>
              {res.changed.map((c) => (
                <tr key={c.id} className="border-t border-line">
                  <td className="py-1 pr-2 font-mono">{c.id}</td>
                  <td className="pr-2 text-ink-2">{c.from ? `${String(c.from.value)} (${c.from.status})` : '–'}</td>
                  <td className="pr-2">→</td>
                  <td>{String(c.to.value)} ({c.to.status})</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}

function Section({ title, copy, children }: { title: string; copy?: unknown; children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-md border border-line">
      <div className="flex items-center justify-between border-b border-line bg-faint px-2.5 py-1">
        <span className="text-[11px] font-semibold">{title}</span>
        {copy !== undefined && (
          <button
            className="cursor-pointer text-[11px] text-accent hover:underline"
            onClick={() => {
              void navigator.clipboard.writeText(typeof copy === 'string' ? copy : JSON.stringify(copy, null, 2));
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </div>
      <div className="p-2.5">{children}</div>
    </div>
  );
}

const Pre = ({ children }: { children: ReactNode }) => (
  <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-faint p-2 font-mono text-[11px] leading-relaxed">{children}</pre>
);

const Json = ({ value }: { value: unknown }) => <Pre>{JSON.stringify(value, null, 2)}</Pre>;

function Collapse({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-[11px] text-ink-2">{label}</summary>
      {children}
    </details>
  );
}

function tryPretty(text: unknown) {
  if (typeof text !== 'string') return JSON.stringify(text, null, 2);
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false }) + '.' + String(at % 1000).padStart(3, '0');
const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms.toFixed(0)} ms`);
