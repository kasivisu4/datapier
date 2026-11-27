import { useState } from 'react';
import { loadDataset, useApp } from '../app/store';
import { Button, cx } from './primitives';
import { PACKS } from '../domain';

export function Start() {
  const phase = useApp((s) => s.phase);
  const progress = useApp((s) => s.progress);
  const error = useApp((s) => s.error);
  const llmStatus = useApp((s) => s.llmStatus);
  const model = useApp((s) => s.llm.model);
  const [drag, setDrag] = useState(false);

  const onFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (f) void loadDataset(f);
  };

  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="w-full max-w-xl">
        <h1 className="text-2xl font-semibold tracking-tight">Explore a dataset, with an agent that shows its working</h1>
        <p className="mt-2 text-ink-2">
          Load a CSV or Parquet file. It is read by DuckDB inside this browser tab and never uploaded. DataPier picks the Domain pack that fits, drafts a Brief, asks only about the choices that change your numbers, and builds a linked dashboard.
        </p>

        {phase === 'loading' ? (
          <div className="mt-6 rounded-lg border border-line bg-panel p-6">
            <div className="flex items-center gap-3">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
              <span>{progress}</span>
            </div>
          </div>
        ) : (
          <label
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
            className={cx('mt-6 flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-8 text-center transition-colors', drag ? 'border-accent bg-accent-soft' : 'border-[#d6d3ca] bg-panel hover:border-accent')}
          >
            <span className="font-medium">Drop a file here, or click to choose</span>
            <span className="text-xs text-muted">.csv or .parquet, up to about 1 GB</span>
            <input type="file" accept=".csv,.parquet,.tsv" className="hidden" onChange={(e) => onFiles(e.target.files)} />
          </label>
        )}

        {PACKS.flatMap((p) => p.samples.map((sample) => ({ p, sample }))).map(({ p, sample }) => (
          <div key={sample.url} className="mt-4 flex items-center gap-3">
            <Button variant="primary" disabled={phase === 'loading'} onClick={() => void loadDataset({ name: sample.fileName, url: sample.url }, p.id)}>
              Use {sample.label.toLowerCase()}
            </Button>
            <span className="text-xs text-muted">{sample.description} · {p.label} Domain pack</span>
          </div>
        ))}

        {error && <p className="mt-4 rounded-md bg-bad-soft px-3 py-2 text-bad">{error}</p>}

        <div className="mt-8 rounded-lg border border-line bg-panel p-4 text-xs text-ink-2">
          {llmStatus === 'ok' ? (
            <p><span className="font-medium text-good">● Model connected:</span> {model}. It will draft the Brief and answer questions.</p>
          ) : llmStatus === 'checking' ? (
            <p>Looking for a local model…</p>
          ) : (
            <p>
              <span className="font-medium text-warn">◐ No model connected.</span> You can still load data, answer questions about the Brief and build the dashboard; the draft will come from column names. For Q&A, start LM Studio with <code className="rounded bg-[#f0efea] px-1">lms server start --cors</code> or run Ollama, then open Model settings.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
