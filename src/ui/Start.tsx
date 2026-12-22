import { useRef, useState, type ReactNode } from 'react';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { LINK_SERVICES } from '../core/dataLink';
import { DEFAULT_ROW_CAP, aboutPart } from '../core/hfDataset';
import { cancelDatasetChoice, loadDataset, loadLink, openDatasetPart, useApp, type DatasetChoice } from '../app/store';
import { Button, cx } from './primitives';
import { PACKS } from '../domain';
import { ChooseClickHouse, ClickHousePanel, useClickHouseStep } from './Connection';
import { field, link as linkStyle, linkMuted, primary } from './startStyle';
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
    <section aria-label="Choose what to load" className="mt-6 border-t border-line pt-6">
      <h2 className="text-[15px] font-medium tracking-[-0.011em]">{choice.repo} on Hugging Face</h2>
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
        <input aria-label="Most rows to load" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={cx(field, 'w-[104px] font-mono text-[13px] tabular-nums', !ok && 'border-bad')} />
        rows{rows > most && ok ? `, the first of ${rows.toLocaleString('en-US')}` : ''}
      </label>
      <p className="mt-1 text-xs text-muted">Only those rows are downloaded. A browser tab works well up to a few million.</p>
      <div className="mt-4 flex items-center gap-4">
        <button type="button" className={primary} disabled={!ok} onClick={() => void openDatasetPart({ ...choice, part }, most)}>Open</button>
        <button type="button" className={linkMuted} onClick={cancelDatasetChoice}>Cancel</button>
      </div>
    </section>
  );
}

/** One of the four ways in, a row between rules: title, a line on what it does, then its control. */
function Way({ title, about, children, dragging, ...drop }: {
  title: string; about: ReactNode; children: ReactNode; dragging?: boolean;
  onDragOver?: (e: React.DragEvent) => void; onDragLeave?: () => void; onDrop?: (e: React.DragEvent) => void;
}) {
  return (
    <section aria-label={title} {...drop} className={cx('border-b border-line py-6', dragging && 'bg-faint')}>
      <h2 className="text-[15px] font-medium leading-[1.3] tracking-[-0.011em]">{title}</h2>
      <div className="mt-1 text-[14px] leading-[1.5] text-muted">{about}</div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** The product, in its own words. While ClickHouse is open it steps back to the tagline. */
function Hero({ compact }: { compact: boolean }) {
  if (compact) return <h1 className="mb-6 pt-8 text-[20px] font-medium leading-[1.3] tracking-[-0.015em]">Every number, with the working shown.</h1>;
  return (
    <header className="pt-12">
      <p className="mb-3 text-[12px] font-medium uppercase tracking-[0.04em] text-muted">DataBrief</p>
      <h1 className="text-[32px] font-medium leading-[1.2] tracking-[-0.022em]">Every number, with the working shown.</h1>
      <p className="mt-2 text-[16px] leading-[1.5] tracking-[-0.011em] text-ink-2">Your data, your definitions, your agent.</p>
      <p className="mt-3 text-[15px] leading-[1.6] text-muted">
        DataBrief turns a file into a live dashboard in this tab and keeps every definition, check and query visible. DuckDB reads it here, so nothing is uploaded and no account is needed. An agent can help. Only you confirm what the numbers mean.
      </p>
    </header>
  );
}

/** Fixed along the bottom, so it stays on screen through every step: which model is connected, and what it may do. */
function ModelBar() {
  const llmStatus = useApp((s) => s.llmStatus);
  const model = useApp((s) => s.llm.model);
  const wide = useClickHouseStep() === 'explore';
  const dot = llmStatus === 'ok' ? 'bg-good' : llmStatus === 'checking' ? 'bg-muted animate-pulse' : 'bg-warn';
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface">
      <div className={cx('mx-auto flex min-h-10 items-center gap-2 px-6 py-2 text-[13px] text-muted', wide ? 'max-w-[1008px]' : 'max-w-[688px]')}>
        <span aria-hidden className={cx('h-1.5 w-1.5 shrink-0 rounded-full', dot)} />
        {llmStatus === 'ok' ? (
          <p><span className="font-medium text-ink">Model connected</span> <span className="font-mono text-[12px]">{model}</span> · It can check the Brief and answer questions. It cannot confirm a definition.</p>
        ) : llmStatus === 'checking' ? (
          <p>Looking for a local model…</p>
        ) : (
          <p>
            <span className="font-medium text-ink">No model connected.</span> You can still load data and explore the dashboard; the Brief will come from column names. For Q&A, start LM Studio with <code className="font-mono text-[12px] text-ink-2">lms server start --cors</code> or run Ollama, then open Model settings.
          </p>
        )}
      </div>
    </div>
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
  const ch = useClickHouseStep();
  const [drag, setDrag] = useState(false);
  const [other, setOther] = useState<'link' | 'sample' | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Kept while the file is fetched, so a link that didn't work can be corrected.
  const [link, setLink] = useState(() => useApp.getState().link);

  const onFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (f) void loadDataset(f);
  };
  const open = (x: string) => { setLink(x); void loadLink(x); };
  const closeClickHouse = () => useConnection.setState({ step: 'closed' });

  const fileInput = <input ref={picker} type="file" aria-label="Data file" accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => onFiles(e.target.files)} />;
  const linkForm = (
    <>
      <form className="flex items-center gap-3" onSubmit={(e) => { e.preventDefault(); void loadLink(link); }}>
        <input
          aria-label="Link to a data file" value={link} onChange={(e) => setLink(e.target.value)} spellCheck={false}
          placeholder="A Hugging Face dataset, GitHub, Google Sheets or Drive, S3…" className={cx(field, 'min-w-0 flex-1')}
        />
        <button type="submit" className={linkStyle} disabled={!link.trim()}>Open link</button>
      </form>
      <details className="mt-2">
        <summary className={cx(linkStyle, 'list-none')}>Which links work?</summary>
        <dl className="mt-3 space-y-3 text-[13px] leading-[1.5] text-muted">
          {LINK_SERVICES.map((s) => (
            <div key={s.name}>
              <dt className="font-medium text-ink">{s.name}</dt>
              <dd>{s.howTo}</dd>
              <dd><code className="break-all font-mono text-[12px] text-ink-2">{s.example}</code></dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  );
  const samples = PACKS.flatMap((p) => p.samples.map((sample) => ({ p, sample })));
  const sampleControls = (
    <>
      {samples.map(({ p, sample }) => (
        <button key={sample.url} type="button" className={linkStyle} onClick={() => void loadDataset({ name: sample.fileName, url: sample.url }, p.id)}>
          Use {sample.label.toLowerCase()}
        </button>
      ))}
      <p className="mt-4 text-[12px] font-medium text-muted">Hugging Face</p>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {EXAMPLE_DATASETS.map((x) => <button key={x.link} type="button" className={linkStyle} title={`${x.about} · ${x.link}`} onClick={() => open(x.link)}>{x.label}</button>)}
      </div>
      <p className="mt-4 text-[12px] font-medium text-muted">GitHub</p>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {EXAMPLE_LINKS.map((x) => <button key={x.link} type="button" className={linkStyle} title={`${x.about} · ${x.link}`} onClick={() => open(x.link)}>{x.label}</button>)}
      </div>
    </>
  );
  const otherWay = (which: 'link' | 'sample', label: string) => (
    <button type="button" className={cx(linkStyle, other === which && 'underline underline-offset-[3px]')} onClick={() => setOther(other === which ? null : which)}>{label}</button>
  );

  return (
    <div className={cx('mx-auto w-full flex-1 px-6 pb-16', ch === 'explore' ? 'max-w-[1008px]' : 'max-w-[688px]')}>
      <Hero compact={ch !== 'closed'} />
      {ch === 'closed' ? (
        <div className="mt-8 border-t border-line">
          <Way
            title="From your computer" about="CSV, TSV, JSON, JSON Lines or Parquet, up to about 1 GB."
            dragging={drag} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
          >
            <label className={cx(primary, 'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent')}>Choose a file{fileInput}</label>
            <p className="mt-2 text-[12px] text-muted">or drop a file on this card</p>
          </Way>
          <Way title="From a link" about="The file comes straight from that website to this tab. It must be open to anyone with the link.">
            {linkForm}
          </Way>
          <Way title="From ClickHouse" about="Browse its tables, then copy a query's rows into this tab or open it live.">
            <ChooseClickHouse />
          </Way>
          <Way title="Try a sample" about={samples.map(({ p, sample }) => <p key={sample.url}>{sample.description} · {p.label} Domain pack.</p>)}>
            {sampleControls}
          </Way>
        </div>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px]">
            <span className="text-muted">Other ways</span>
            <label className={linkStyle}>From your computer{fileInput}</label>
            {otherWay('link', 'From a link')}
            {otherWay('sample', 'Try a sample')}
          </div>
          {other && (
            <div className="mb-6 border-y border-line py-4">
              {other === 'link' ? <><p className="mb-3 text-[14px] leading-[1.5] text-muted">The file comes straight from that website to this tab. It must be open to anyone with the link.</p>{linkForm}</> : sampleControls}
              <div><button type="button" className={cx(linkMuted, 'mt-4')} onClick={() => { setOther(null); closeClickHouse(); }}>Back to all four ways</button></div>
            </div>
          )}
          <ClickHousePanel />
        </>
      )}
      {choice && <DatasetPicker key={choice.repo} choice={choice} />}
      {error && error !== clickHouseFailed && <p role="alert" className="mt-4 border-l-2 border-bad pl-3 text-[13px] text-bad">{error}</p>}
      <ModelBar />
    </div>
  );
}
