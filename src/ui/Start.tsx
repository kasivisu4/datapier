import { useState } from 'react';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { LINK_SERVICES } from '../core/dataLink';
import { DEFAULT_ROW_CAP, aboutPart } from '../core/hfDataset';
import { cancelDatasetChoice, loadDataset, loadLink, openDatasetPart, useApp, type DatasetChoice } from '../app/store';
import { Button, cx } from './primitives';
import { PACKS } from '../domain';
import { useConnection } from '../app/connection';
import { ClickHousePanel, useClickHouseStep } from './Connection';
import { useAgents } from '../app/agents';

/** Public Hugging Face datasets to try. */
const EXAMPLE_DATASETS = [
  { label: 'Census income', about: 'Adult income prediction table', link: 'https://huggingface.co/datasets/scikit-learn/adult-census-income' },
  { label: 'California housing', about: 'Block-group housing values', link: 'https://huggingface.co/datasets/gvlassis/california_housing' },
  { label: 'Bank complaints', about: 'CFPB consumer complaints', link: 'https://huggingface.co/datasets/Mouwiya/cfpb-consumer-complaints' },
];

/** Public files to try a link with. */
const EXAMPLE_LINKS = [
  { label: 'Apple stock', about: 'Daily OHLCV', link: 'https://github.com/plotly/datasets/blob/master/2014_apple_stock.csv' },
  { label: 'Gapminder', about: 'Country indicators over time', link: 'https://github.com/plotly/datasets/blob/master/gapminder_unfiltered.csv' },
  { label: 'COVID-19 by country', about: 'Cases and deaths by day', link: 'https://github.com/datasets/covid-19/blob/main/data/countries-aggregated.csv' },
];

/** A Hugging Face dataset's parts, and how many rows to load. */
function DatasetPicker({ choice }: { choice: DatasetChoice }) {
  const [part, setPart] = useState(choice.part);
  const [limit, setLimit] = useState(DEFAULT_ROW_CAP.toLocaleString('en-US'));
  const most = Number(limit.replace(/[,\s_]/g, ''));
  const ok = Number.isInteger(most) && most > 0;
  const rows = choice.parts.find((p) => p.id === part)?.rows ?? 0;
  return (
    <section aria-label="Choose what to load" className="mt-3 rounded border border-ink bg-panel p-3">
      <h2 className="text-[13px] font-medium">{choice.repo} on Hugging Face</h2>
      {choice.parts.length > 1 && (
        <fieldset className="mt-2">
          <legend className="text-[12px] text-ink-2">It has {choice.parts.length} parts. Which one?</legend>
          <div className="mt-1.5 max-h-56 space-y-1 overflow-y-auto">
            {choice.parts.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-baseline gap-2">
                <input type="radio" name="dataset-part" checked={part === p.id} onChange={() => setPart(p.id)} />
                <span className="font-medium">{p.id}</span>
                <span className="text-[12px] text-muted">{aboutPart(p)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {choice.parts.length === 1 && <p className="mt-1 text-[12px] text-muted">{aboutPart(choice.parts[0])}</p>}
      <label className="mt-3 flex items-center gap-2 text-[12px] text-ink-2">
        Load at most
        <input aria-label="Most rows to load" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={cx('h-7 w-28 rounded border bg-panel px-2 text-ink outline-none focus:border-ink', ok ? 'border-line' : 'border-bad')} />
        rows{rows > most && ok ? `, the first of ${rows.toLocaleString('en-US')}` : ''}
      </label>
      <div className="mt-3 flex gap-3">
        <Button variant="primary" disabled={!ok} onClick={() => void openDatasetPart({ ...choice, part }, most)}>Open</Button>
        <button type="button" className="cursor-pointer text-[13px] text-muted underline underline-offset-2" onClick={cancelDatasetChoice}>Cancel</button>
      </div>
    </section>
  );
}

/** @guide home 1 Open a file
 * Drop in a file or paste a link. The charts are there at once: no account, no model, and nothing uploaded. [What you can open](data)
 *
 * ![A dashboard, seconds after opening a file](/dashboard.webp)
 */

export function Start() {
  const error = useApp((s) => s.error);
  const clickHouseFailed = useConnection((s) => s.failed);
  const choice = useApp((s) => s.datasetChoice);
  const llmStatus = useApp((s) => s.llmStatus);
  const model = useApp((s) => s.llm.model);
  const [drag, setDrag] = useState(false);
  const [link, setLink] = useState(() => useApp.getState().link);
  const ch = useClickHouseStep();
  const sample = PACKS.flatMap((p) => p.samples.map((s) => ({ p, sample: s })))[0];

  const onFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (f) void loadDataset(f);
  };

  return (
    <main className="flex-1 overflow-y-auto px-8 py-8">
      <div className="grid overflow-hidden rounded-[6px] border border-line bg-panel lg:grid-cols-[1.35fr_1fr]">
        <section
          className={cx('p-4 transition-colors', drag && 'outline outline-2 outline-ink outline-offset-[-2px]')}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
        >
          <table className="w-full border-collapse font-mono text-[12px]">
            <thead>
              <tr className="text-left font-sans text-[12px] font-medium text-muted">
                <th className="border-b border-line px-2 py-1.5 font-medium">name</th>
                <th className="border-b border-line px-2 py-1.5 font-medium">type</th>
                <th className="border-b border-line px-2 py-1.5 font-medium">role</th>
              </tr>
            </thead>
            <tbody>
              {[0, 1, 2].map((i) => (
                <tr key={i}><td className="h-7 border-b border-line px-2">&nbsp;</td><td className="border-b border-line" /><td className="border-b border-line" /></tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[13px] text-ink-2">
            Drop a file onto this table, or{' '}
            <label className="cursor-pointer text-ink underline underline-offset-2">
              choose one
              <input type="file" aria-label="Data file" accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => onFiles(e.target.files)} />
            </label>
            .
          </p>
          <p className="mt-1.5 text-[12px] text-muted">CSV, TSV, JSON, JSON Lines, or Parquet. DuckDB reads it in this tab. Nothing is uploaded.</p>
        </section>

        {sample && (
          <section className="border-t border-line p-4 lg:border-t-0 lg:border-l">
            <p className="mb-1 text-[14px] font-medium">{sample.sample.fileName}</p>
            {sample.sample.intake ? (
              <>
                <p className="mb-3 text-[12px] tabular-nums text-muted">{sample.sample.intake.meta}</p>
                <p className="mb-2.5 text-[13px] font-medium">{sample.sample.intake.packLine}</p>
                <p className="mb-2 text-[13px] text-muted">The rules will assume</p>
                <ul className="mb-3 list-none space-y-1 p-0 text-[13px] text-ink-2">
                  {sample.sample.intake.assumes.map((a) => (
                    <li key={a.label}><span className="text-muted">{a.label} —</span> {a.value}</li>
                  ))}
                </ul>
                {sample.sample.intake.notes.map((n) => (
                  <p key={n} className="mb-1.5 text-[13px] text-ink-2">{n}</p>
                ))}
              </>
            ) : (
              <>
                <p className="mb-2 text-[13px] text-ink-2">{sample.sample.description}</p>
                <p className="mb-3 text-[13px] text-muted">Pack — {sample.p.label}</p>
              </>
            )}
            <p className="mt-3.5">
              <Button variant="primary" onClick={() => void loadDataset({ name: sample.sample.fileName, url: sample.sample.url }, sample.p.id)}>
                Open sample
              </Button>
            </p>
          </section>
        )}
      </div>

      <div className="my-6 h-px bg-line" />

      <ul className="list-none space-y-0 p-0">
        <li className="grid gap-4 border-b border-line py-3 md:grid-cols-[140px_1fr_auto] md:items-start">
          <div className="text-[13px] font-medium">From a link</div>
          <div>
            <p className="text-[13px] text-ink-2">Downloaded into this tab. A loaded dataset: everything in DataPier works.</p>
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void loadLink(link); }}>
              <input
                aria-label="Link to a data file" value={link} onChange={(e) => setLink(e.target.value)} spellCheck={false}
                placeholder="Hugging Face, GitHub, Sheets, Drive, S3…"
                className="h-8 min-w-0 flex-1 rounded border border-line bg-panel px-2 outline-none focus:border-ink"
              />
              <button type="submit" disabled={!link.trim()} className="cursor-pointer text-[13px] text-ink underline underline-offset-2 disabled:opacity-40">Open</button>
            </form>
            {choice && <DatasetPicker key={choice.repo} choice={choice} />}
            <details className="mt-1.5 text-[12px] text-ink-2">
              <summary className="cursor-pointer underline underline-offset-2">Which links work?</summary>
              <dl className="mt-2 max-h-72 space-y-2 overflow-y-auto rounded border border-line bg-panel p-3">
                {LINK_SERVICES.map((s) => (
                  <div key={s.name}>
                    <dt className="font-medium text-ink">{s.name}</dt>
                    <dd>{s.howTo}</dd>
                    <dd><code className="break-all text-muted">{s.example}</code></dd>
                  </div>
                ))}
              </dl>
            </details>
          </div>
        </li>

        <li className={cx('border-b border-line py-3', ch !== 'closed' ? 'grid gap-4 md:grid-cols-[140px_1fr]' : 'grid gap-4 md:grid-cols-[140px_1fr_auto] md:items-start')}>
          <div className="text-[13px] font-medium">ClickHouse</div>
          <div>
            {ch === 'closed' ? (
              <p className="text-[13px] text-ink-2">Browse its tables, then copy a query's rows into this tab or open it live.</p>
            ) : (
              <ClickHousePanel />
            )}
          </div>
          {ch === 'closed' && (
            <button
              type="button"
              className="cursor-pointer justify-self-start text-[13px] text-ink underline underline-offset-2 md:justify-self-end"
              onClick={() => useConnection.setState({ step: useConnection.getState().status === 'ok' ? 'explore' : 'connect', failed: '' })}
            >
              Connect
            </button>
          )}
        </li>

        <li className="grid gap-4 border-b border-line py-3 md:grid-cols-[140px_1fr]">
          <div className="text-[13px] font-medium">Examples</div>
          <div className="flex flex-col gap-1">
            {[...EXAMPLE_DATASETS, ...EXAMPLE_LINKS].map((x) => (
              <div key={x.link} className="flex flex-wrap items-baseline gap-4">
                <span className="min-w-[140px] font-medium">{x.label}</span>
                <span className="flex-1 text-[13px] text-ink-2">{x.about}</span>
                <button type="button" className="cursor-pointer text-[13px] text-ink underline underline-offset-2" onClick={() => { setLink(x.link); void loadLink(x.link); }}>Open</button>
              </div>
            ))}
          </div>
        </li>
      </ul>

      <ConnectionFoot />

      {error && error !== clickHouseFailed && <p className="mt-4 rounded bg-bad-soft px-3 py-2 text-bad">{error}</p>}

      <p className="mt-6 max-w-[68ch] text-[13px] text-muted">
        {llmStatus === 'ok' ? (
          <>Model connected: {model}. It drafts the Brief from your columns before the charts are drawn. It cannot confirm a definition.</>
        ) : (
          <>No model connected. The Brief is drafted from column names. Connect one if you want the model to choose the definitions.</>
        )}
      </p>
    </main>
  );
}

function ConnectionFoot() {
  const agents = useAgents();
  const llmStatus = useApp((s) => s.llmStatus);
  return (
    <div className="mt-4 space-y-1 text-[13px] text-muted">
      <div>Model · {llmStatus === 'ok' ? 'connected' : 'off'}</div>
      <div>MCP · {agents.on ? 'on' : 'off'}{agents.on ? (agents.share ? ', may see values' : ', names and types only') : ''}</div>
    </div>
  );
}
