import { useEffect, useState } from 'react';
import { connectModel, useApp } from '../app/store';
import { PRESETS, trustOf } from '../llm/client';
import { classifyEndpoint, loopbackHint } from '../core/privacy';
import { Button, cx, Tag } from './primitives';

export function ModelPill() {
  const status = useApp((s) => s.llmStatus);
  const model = useApp((s) => s.llm.model);
  const llm = useApp((s) => s.llm);
  return (
    <button
      onClick={() => useApp.setState({ settingsOpen: true })}
      className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line px-2.5 text-xs hover:bg-wash"
      title="Model settings"
    >
      <span className={cx('h-2 w-2 rounded-full', status === 'ok' ? 'bg-good' : status === 'checking' ? 'bg-muted animate-pulse' : 'bg-warn')} />
      {status === 'ok' ? <span className="max-w-44 truncate">{model}</span> : status === 'checking' ? 'Connecting…' : 'No model'}
      {status === 'ok' && <Tag tone={trustOf(llm) === 'local' ? 'accent' : 'warn'}>{trustOf(llm)}</Tag>}
    </button>
  );
}

export function Settings() {
  const open = useApp((s) => s.settingsOpen);
  const llm = useApp((s) => s.llm);
  const status = useApp((s) => s.llmStatus);
  const models = useApp((s) => s.llmModels);
  const error = useApp((s) => s.llmError);
  const [draft, setDraft] = useState(llm);
  useEffect(() => setDraft(llm), [llm, open]);
  if (!open) return null;
  const trust = classifyEndpoint(draft.baseUrl);
  const hint = status === 'offline' ? loopbackHint(error, location.origin, llm.baseUrl) : null;
  const close = () => useApp.setState({ settingsOpen: false });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" onClick={close}>
      <div role="dialog" aria-label="Model settings" className="w-full max-w-md rounded-xl border border-line bg-panel p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Model settings</h2>
          <button onClick={close} className="cursor-pointer text-muted hover:text-ink" aria-label="Close">✕</button>
        </div>
        <p className="mt-1 text-xs text-muted">Any OpenAI-compatible server. Local models are recommended; 7–14B works, 27B+ writes better SQL.</p>

        <div className="mt-4 flex gap-1.5">
          {PRESETS.map((p) => (
            <Button key={p.label} size="sm" variant={draft.baseUrl === p.baseUrl ? 'primary' : 'default'} onClick={() => void connectModel({ baseUrl: p.baseUrl })}>{p.label}</Button>
          ))}
        </div>

        <label className="mt-3 block text-xs font-medium">Server address
          <div className="mt-1 flex gap-1.5">
            <input value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} className="h-8 flex-1 rounded-md border border-line px-2 font-mono text-xs" />
            <Button size="sm" onClick={() => void connectModel({ baseUrl: draft.baseUrl, apiKey: draft.apiKey })}>Connect</Button>
          </div>
        </label>
        <div className="mt-1.5 text-[11px]">
          {trust === 'local' ? <span className="text-good">Local: stays on your machine or network.</span> : <span className="text-warn">Cloud: only column names and types are sent unless you allow more below.</span>}
        </div>

        {trust === 'cloud' && (
          <>
            <label className="mt-3 block text-xs font-medium">API key
              <input type="password" value={draft.apiKey} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })} className="mt-1 h-8 w-full rounded-md border border-line px-2 font-mono text-xs" />
            </label>
            <label className="mt-3 flex items-center gap-2 text-xs">
              <input type="checkbox" checked={draft.shareValues} onChange={(e) => void connectModel({ shareValues: e.target.checked })} />
              Share data values (statistics and top values) with this model
            </label>
          </>
        )}

        <label className="mt-3 block text-xs font-medium">Model
          <select
            value={llm.model}
            disabled={status !== 'ok'}
            onChange={(e) => void connectModel({ model: e.target.value })}
            className="mt-1 h-8 w-full cursor-pointer rounded-md border border-line bg-panel px-2 text-xs"
          >
            {models.length === 0 && <option value="">No models found</option>}
            {models.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>

        {status === 'offline' && (
          <div className="mt-3 rounded-md bg-warn-soft p-2.5 text-[11px] text-warn">
            <p>Could not reach the server{error ? `: ${error}` : '.'}</p>
            <p className="mt-1">LM Studio: <code>lms server start --cors</code> · Ollama: <code>ollama serve</code> (allows localhost by default)</p>
            {hint && <p data-loopback-hint className="mt-1">{hint}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
