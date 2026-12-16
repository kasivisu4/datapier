import { useState, type ReactNode } from 'react';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { LINK_SERVICES } from '../core/dataLink';
import { DEFAULT_ROW_CAP, aboutPart } from '../core/hfDataset';
import { cancelDatasetChoice, loadDataset, loadLink, openDatasetPart, useApp, type DatasetChoice } from '../app/store';
import { Button, cx } from './primitives';
import { PACKS } from '../domain';
import { FromClickHouse } from './Connection';
import { useConnection } from '../app/connection';

/** Public Hugging Face datasets to try: one small, one with several parts, one far larger than a tab holds. */
const EXAMPLE_DATASETS = [
  { label: 'Census income', about: '32,561 people: age, work, education, income', link: 'https://huggingface.co/datasets/scikit-learn/adult-census-income' },
  { label: 'California housing', about: 'house prices by district, in 3 parts', link: 'https://huggingface.co/datasets/gvlassis/california_housing' },
  { label: 'Bank complaints', about: '16.5 million complaints about US banks and lenders', link: 'https://huggingface.co/datasets/Mouwiya/cfpb-consumer-complaints' },
];

/** Public files to try a link with. */
const EXAMPLE_LINKS = [
  { label: 'Apple stock, 2014', about: 'daily prices', link: 'https://github.com/plotly/datasets/blob/master/2014_apple_stock.csv' },
  { label: 'Gapminder', about: 'countries by year', link: 'https://github.com/plotly/datasets/blob/master/gapminder_unfiltered.csv' },
  { label: 'COVID-19 by country', about: 'daily cases', link: 'https://github.com/datasets/covid-19/blob/main/data/countries-aggregated.csv' },
];

/** A Hugging Face dataset's parts, and how many rows to load. */
function DatasetPicker({ choice }: { choice: DatasetChoice }) {
  const [part, setPart] = useState(choice.part);
  const [limit, setLimit] = useState(DEFAULT_ROW_CAP.toLocaleString('en-US'));
  const most = Number(limit.replace(/[,\s_]/g, ''));
  const ok = Number.isInteger(most) && most > 0;
  const rows = choice.parts.find((p) => p.id === part)?.rows ?? 0;
  return (
    <section aria-label="Choose what to load" className="mt-6 rounded-lg border border-accent bg-panel p-4">
      <h2 className="text-[13px] font-semibold">{choice.repo} on Hugging Face</h2>
      {choice.parts.length > 1 && (
        <fieldset className="mt-2">
          <legend className="text-xs text-ink-2">It has {choice.parts.length} parts. Which one?</legend>
          <div className="mt-1.5 max-h-56 space-y-1 overflow-y-auto">
            {choice.parts.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-baseline gap-2">
                <input type="radio" name="dataset-part" checked={part === p.id} onChange={() => setPart(p.id)} />
                <span className="font-medium">{p.id}</span>
                <span className="text-xs text-muted">{aboutPart(p)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {choice.parts.length === 1 && <p className="mt-1 text-xs text-muted">{aboutPart(choice.parts[0])}</p>}
      <label className="mt-3 flex items-center gap-2 text-xs text-ink-2">
        Load at most
        <input aria-label="Most rows to load" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={cx('h-7 w-28 rounded-md border bg-panel px-2 text-ink outline-none focus:border-accent', ok ? 'border-line' : 'border-bad')} />
        rows{rows > most && ok ? `, the first of ${rows.toLocaleString('en-US')}` : ''}
      </label>
      <p className="mt-1 text-xs text-muted">Only those rows are downloaded. A browser tab works well up to a few million.</p>
      <div className="mt-3 flex gap-2">
        <Button variant="primary" disabled={!ok} onClick={() => void openDatasetPart({ ...choice, part }, most)}>Open</Button>
        <Button onClick={cancelDatasetChoice}>Cancel</Button>
      </div>
    </section>
  );
}

function Way({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-6">
      <h2 className="mb-2 text-[13px] font-semibold">{title}</h2>
      {children}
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
  // Kept while the file is fetched, so a link that didn't work can be corrected.
  const [link, setLink] = useState(() => useApp.getState().link);

  const onFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (f) void loadDataset(f);
  };

  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="w-full max-w-xl">
        <h1 className="text-2xl font-semibold tracking-tight">Explore a dataset, with an agent that shows its working</h1>
        <p className="mt-2 text-ink-2">
          Load a CSV, JSON or Parquet file, or paste a link to one. It is read by DuckDB inside this browser tab, and nothing is uploaded unless you choose to share. No account needed. DataPier picks the Domain pack that fits, shows a linked dashboard right away, and marks every choice that changes your numbers so you can settle it.
        </p>

            <Way title="From your computer">
              <label
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
                className={cx('flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors focus-within:border-accent', drag ? 'border-accent bg-accent-soft' : 'border-edge bg-panel hover:border-accent')}
              >
                <span className="font-medium">Drop a file here, or click to choose</span>
                <span className="text-xs text-muted">CSV, TSV, JSON, JSON Lines or Parquet, up to about 1 GB</span>
                <input type="file" aria-label="Data file" accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => onFiles(e.target.files)} />
              </label>
            </Way>

            <Way title="From a link">
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void loadLink(link); }}>
                <input
                  aria-label="Link to a data file" value={link} onChange={(e) => setLink(e.target.value)} spellCheck={false}
                  placeholder="A Hugging Face dataset, GitHub, Google Sheets or Drive, S3…"
                  className="h-8 min-w-0 flex-1 rounded-md border border-line bg-panel px-2.5 outline-none focus:border-accent"
                />
                <Button type="submit" variant="primary" disabled={!link.trim()}>Open link</Button>
              </form>
              <p className="mt-1.5 text-xs text-muted">The file comes straight from that website to this tab. It must be open to anyone with the link.</p>
              {choice && <DatasetPicker key={choice.repo} choice={choice} />}
              <details className="mt-1.5 text-xs text-ink-2">
                <summary className="cursor-pointer text-accent">Which links work?</summary>
                <dl className="mt-2 max-h-72 space-y-2.5 overflow-y-auto rounded-lg border border-line bg-panel p-3">
                  {LINK_SERVICES.map((s) => (
                    <div key={s.name}>
                      <dt className="font-medium text-ink">{s.name}</dt>
                      <dd>{s.howTo}</dd>
                      <dd><code className="break-all text-muted">{s.example}</code></dd>
                    </div>
                  ))}
                </dl>
              </details>
            </Way>

            <Way title="From ClickHouse">
              <FromClickHouse />
            </Way>

            <Way title="Try a sample">
              {PACKS.flatMap((p) => p.samples.map((sample) => ({ p, sample }))).map(({ p, sample }) => (
                <div key={sample.url} className="flex items-center gap-3">
                  <Button variant="primary" onClick={() => void loadDataset({ name: sample.fileName, url: sample.url }, p.id)}>
                    Use {sample.label.toLowerCase()}
                  </Button>
                  <span className="text-xs text-muted">{sample.description} · {p.label} Domain pack</span>
                </div>
              ))}
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>From Hugging Face:</span>
                {EXAMPLE_DATASETS.map((x) => <Button key={x.link} size="sm" title={`${x.about} · ${x.link}`} onClick={() => { setLink(x.link); void loadLink(x.link); }}>{x.label}</Button>)}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>From GitHub:</span>
                {EXAMPLE_LINKS.map((x) => <Button key={x.link} size="sm" title={`${x.about} · ${x.link}`} onClick={() => { setLink(x.link); void loadLink(x.link); }}>{x.label}</Button>)}
              </div>
            </Way>

        {error && error !== clickHouseFailed && <p className="mt-4 rounded-md bg-bad-soft px-3 py-2 text-bad">{error}</p>}

        <div className="mt-8 rounded-lg border border-line bg-panel p-4 text-xs text-ink-2">
          {llmStatus === 'ok' ? (
            <p><span className="font-medium text-good">● Model connected:</span> {model}. It will check the Brief and answer questions.</p>
          ) : llmStatus === 'checking' ? (
            <p>Looking for a local model…</p>
          ) : (
            <p>
              <span className="font-medium text-warn">◐ No model connected.</span> You can still load data and explore the dashboard; the Brief will come from column names. For Q&A, start LM Studio with <code className="rounded bg-wash px-1">lms server start --cors</code> or run Ollama, then open Model settings.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
