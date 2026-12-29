import { useRef, useState, type ReactNode } from 'react';
import { TAGLINE } from './People';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { LINK_SERVICES } from '../core/dataLink';
import { DEFAULT_ROW_CAP, aboutPart } from '../core/hfDataset';
import { cancelDatasetChoice, loadDataset, loadLink, openDatasetPart, openLive, useApp, type DatasetChoice } from '../app/store';
import { cx } from './primitives';
import { PACKS } from '../domain';
import { FromWorkspace } from './Product';
import { chooseClickHouse, ClickHousePanel, useClickHouseStep } from './Connection';
import { field, link as linkStyle, linkMuted, primary } from './startStyle';
import { useConnection } from '../app/connection';
import { addFiles, useSources } from '../app/sources';
import { clearSaved, openWorkHere, useAutosave } from '../app/autosave';

/** Public Hugging Face datasets to try a link with: one small, one with several parts, one far larger than a tab holds. */
const EXAMPLES = [
  { label: 'Census income', about: '32,561 people: age, work, education, income', link: 'https://huggingface.co/datasets/scikit-learn/adult-census-income' },
  { label: 'California housing', about: 'house prices by district, in 3 parts', link: 'https://huggingface.co/datasets/gvlassis/california_housing' },
  { label: 'Bank complaints', about: '16.5 million complaints about US banks and lenders', link: 'https://huggingface.co/datasets/Mouwiya/cfpb-consumer-complaints' },
];

/** A Hugging Face dataset's parts, and how many rows to load. */
function DatasetPicker({ choice }: { choice: DatasetChoice }) {
  const [part, setPart] = useState(choice.part);
  const [limit, setLimit] = useState(DEFAULT_ROW_CAP.toLocaleString('en-US'));
  const most = Number(limit.replace(/[,\s_]/g, ''));
  const ok = Number.isInteger(most) && most > 0;
  const rows = choice.parts.find((p) => p.id === part)?.rows ?? 0;
  return (
    <section aria-label="Choose what to load" className="card mt-3 px-4 py-4">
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

/** One source, a card. Its first line is the button; what it asks for, if anything, opens under it. */
function Source({ title, about, aside, onClick, open, active, children }: {
  title: string; about: string; aside?: ReactNode; onClick: () => void; open?: boolean; active?: boolean; children?: ReactNode;
}) {
  return (
    <section aria-label={title} className={cx('card transition-colors duration-[120ms]', active ? 'border-select!' : !open && 'hover:border-edge!')}>
      <button
        type="button" onClick={onClick} aria-expanded={open} aria-label={title} aria-description={about}
        className="flex w-full cursor-pointer items-center gap-4 rounded-xl px-4 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-ink">{title}</span>
          <span className="mt-0.5 block text-[12px] leading-[1.4] text-muted">{about}</span>
        </span>
        {aside}
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  );
}

/** @guide home 1 Open a file
 * Drop in a file or paste a link. The charts are there at once: no model to set up, and no data uploaded. [What you can open](data)
 *
 * ![A dashboard, seconds after opening a file](/dashboard.webp)
 */

/** Over data that is open: the way back to it. After a reload whose data wasn't kept: how to go on. */
function Resume() {
  const open = useApp((s) => (s.profile ? s.product?.title ?? s.fileName : ''));
  const waiting = useAutosave((s) => s.waiting);
  const connected = useConnection((s) => s.status === 'ok');
  const [forgetting, setForgetting] = useState(false);
  if (open) return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-l-2 border-edge pl-3 text-[13px] text-ink-2">
      <span><b className="font-medium text-ink">{open}</b> is still open. Opening other data replaces it.</span>
      <button type="button" className={linkStyle} onClick={() => { useConnection.setState({ step: 'closed' }); useApp.setState({ choosing: false, error: null, datasetChoice: null }); }}>Back to {open}</button>
    </div>
  );
  if (!waiting) return null;
  return (
    <section aria-label="Pick up where you left off" className="mb-4 border-l-2 border-edge pl-3 text-[13px] text-ink-2">
      <p className="font-medium text-ink">Pick up where you left off</p>
      <p className="mt-0.5">{waiting.liveSql ? 'Your dashboard reads ClickHouse live. Connect again, and it comes back.' : <>Open <b className="font-medium text-ink">{waiting.fileName}</b> again and your dashboard comes back. Its data {waiting.here !== undefined ? 'is on the computer you used last' : 'isn\'t in this browser'}.</>}</p>
      <div className="flex gap-4">
        {waiting.liveSql && (connected
          ? <button type="button" className={linkStyle} onClick={() => void openLive(waiting.liveSql)}>Open it live again</button>
          : <button type="button" className={linkStyle} onClick={() => useConnection.setState({ step: 'connect', failed: '' })}>Connect to ClickHouse</button>)}
        {waiting.here !== undefined
          ? <button type="button" className={linkStyle} onClick={() => void openWorkHere()}>Open {waiting.here} instead</button>
          : forgetting
            ? <span className="flex flex-wrap gap-x-4">Delete the dashboard from your account too? <button type="button" className={linkStyle} onClick={() => { setForgetting(false); void clearSaved(); }}>Delete it</button><button type="button" className={linkMuted} onClick={() => setForgetting(false)}>Keep it</button></span>
            : <button type="button" className={linkMuted} onClick={() => setForgetting(true)}>Forget it</button>}
      </div>
    </section>
  );
}

/** Explore before any data is open: where to read it from. What the workspace offers is under it. */
export function Start() {
  const error = useApp((s) => s.error);
  const clickHouseFailed = useConnection((s) => s.failed);
  const address = useConnection((s) => s.address);
  const choice = useApp((s) => s.datasetChoice);
  const ch = useClickHouseStep();
  const [drag, setDrag] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  // Kept while the file is fetched, so a link that didn't work can be corrected.
  const [link, setLink] = useState(() => useApp.getState().link);
  const [linking, setLinking] = useState(!!link);

  const onFiles = (files: FileList | null) => {
    // Several at once: the first one opens, and the others wait beside it.
    if (files?.length) void addFiles([...files]).then(() => { if (files.length > 1 && useApp.getState().profile) useSources.setState({ open: true }); }, () => useSources.setState({ open: true }));
  };
  const open = (x: string) => { setLink(x); void loadLink(x); };

  return (
    <div
      className={cx('mx-auto w-full px-6 pb-16 pt-10 max-sm:px-4 max-sm:pt-6', ch === 'explore' ? 'max-w-[1008px]' : 'max-w-[640px]')}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
    >
      <div className="mb-6 border-b border-line/80 pb-4">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-brand">DataPier</p>
        <h1 className="text-[20px] font-semibold leading-[1.25] tracking-[-0.025em] text-ink">{TAGLINE}</h1>
      </div>
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="text-[16px] font-semibold">Your data</h2>
        <p className="text-[12px] text-muted">Only you can see it</p>
      </div>
      <Resume />
      {ch !== 'closed' ? <ClickHousePanel /> : (
        <div className="space-y-3">
          <input ref={picker} type="file" aria-label="Data file" multiple tabIndex={-1} accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => onFiles(e.target.files)} />
          <Source title="File" about={drag ? 'Drop it to open it' : 'CSV, Parquet or JSON. Choose one or more, or drop them here'} active={drag} onClick={() => picker.current?.click()} />
          <Source title="Link" about="A web address or Hugging Face dataset" open={linking} onClick={() => setLinking(!linking)}>
            <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void loadLink(link); }}>
              <input
                aria-label="Link to a data file" value={link} onChange={(e) => setLink(e.target.value)} spellCheck={false} autoFocus
                placeholder="https://" className={cx(field, 'min-w-0 flex-1')}
              />
              <button type="submit" className={primary} disabled={!link.trim()}>Open link</button>
            </form>
            <p className="mt-3 text-[12px] leading-[1.6] text-muted">
              Try {EXAMPLES.map((x, i) => <span key={x.link}>{i > 0 && ', '}<button type="button" className="cursor-pointer text-ink-2 underline decoration-line underline-offset-[3px] hover:text-ink" title={`${x.about} · ${x.link}`} onClick={() => open(x.link)}>{x.label}</button></span>)}
            </p>
            <details className="mt-1">
              <summary className="inline-block cursor-pointer list-none text-[12px] text-muted hover:text-ink hover:underline hover:underline-offset-[3px]">Which links work?</summary>
              <dl className="mt-3 space-y-3 text-[12px] leading-[1.5] text-muted">
                {LINK_SERVICES.map((s) => (
                  <div key={s.name}>
                    <dt className="font-medium text-ink">{s.name}</dt>
                    <dd>{s.howTo}</dd>
                    <dd><code className="break-all font-mono text-ink-2">{s.example}</code></dd>
                  </div>
                ))}
              </dl>
            </details>
          </Source>
          <Source
            title="Your own ClickHouse" about="Your address and sign-in, read-only" onClick={chooseClickHouse}
            aside={address && <span className="min-w-0 truncate font-mono text-[12px] text-muted max-sm:hidden">{address.user}@{new URL(address.url).host}</span>}
          />
        </div>
      )}
      {choice && <DatasetPicker key={choice.repo} choice={choice} />}
      {error && error !== clickHouseFailed && <p role="alert" className="mt-4 border-l-2 border-bad pl-3 text-[13px] text-bad">{error}</p>}
      {ch === 'closed' && <FromWorkspace />}
      {ch === 'closed' && (
        <p className="mt-6 text-[12px] text-muted">
          No data at hand? {PACKS.flatMap((p) => p.samples.map((x) => (
            <button key={x.url} type="button" className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-[3px] hover:decoration-ink" title={x.description} onClick={() => void loadDataset({ name: x.fileName, url: x.url }, p.id)}>Use {x.label.toLowerCase()}</button>
          )))}
        </p>
      )}
    </div>
  );
}
