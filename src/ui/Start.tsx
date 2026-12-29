import { useRef, useState, type ReactNode } from 'react';
import { TAGLINE } from './People';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { LINK_SERVICES } from '../core/dataLink';
import { cancelDatasetChoice, loadDataset, loadLink, openDatasetPart, openLive, useApp } from '../app/store';
import { Button, cx } from './primitives';
import { PACKS } from '../domain';
import { FromWorkspace } from './Product';
import { chooseClickHouse, ClickHousePanel, useClickHouseStep } from './Connection';
import { field, link as linkStyle, linkMuted, primary } from './startStyle';
import { useConnection } from '../app/connection';
import { addFiles, dropStaged, isStaged, useSources } from '../app/sources';
import { DatasetPicker } from './DatasetPicker';
import { Combine, useOpenSources, rowsOf } from './Sources';
import { run } from '../tools';
import { clearSaved, openWorkHere, useAutosave } from '../app/autosave';

/** Public Hugging Face datasets to try a link with: one small, one with several parts, one far larger than a tab holds. */
const EXAMPLES = [
  { label: 'Census income', about: '32,561 people: age, work, education, income', link: 'https://huggingface.co/datasets/scikit-learn/adult-census-income' },
  { label: 'California housing', about: 'house prices by district, in 3 parts', link: 'https://huggingface.co/datasets/gvlassis/california_housing' },
  { label: 'Bank complaints', about: '16.5 million complaints about US banks and lenders', link: 'https://huggingface.co/datasets/Mouwiya/cfpb-consumer-complaints' },
];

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

/** @guide start 12 Several files at once
 * Drop two or more files and they wait on the start page, with how they would go together: files with the same columns are stacked, and a file that shares a column is looked up by it. Click [[Combine & open dashboard]] to make one dashboard of them all.
 *
 * [[Open alone]] opens one of them and leaves the others beside it.
 */
/** Files that wait to be combined: how they go together, with one click to open them all. No dashboard was made of the first one. */
function Staged({ onFiles }: { onFiles: (files: FileList | null) => void }) {
  const sources = useOpenSources(), busy = useSources((s) => !!s.busy), picker = useRef<HTMLInputElement>(null);
  return (
    <section aria-label="Files to combine" className="card px-4 py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="min-w-0 flex-1 text-[13px] font-semibold">{sources.length} {sources.length === 1 ? 'file' : 'files'} read, and nothing opened yet</h3>
        <input ref={picker} type="file" multiple aria-label="Files to add" tabIndex={-1} accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        <Button size="sm" disabled={busy} onClick={() => picker.current?.click()}>Add another file</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void dropStaged()}>Start over</Button>
      </div>
      <ul className="mt-2 divide-y divide-line border-y border-line">{sources.map((x) => (
        <li key={x.id} data-source={x.id} className="flex min-h-11 items-center gap-3 py-1.5 text-[13px]">
          <span className="min-w-0 flex-1"><span className="block truncate font-medium" title={x.name}>{x.name}</span><span className="block text-[12px] tabular-nums text-muted">{rowsOf(x)} · {x.columns.length} columns</span></span>
          <Button size="sm" variant="ghost" disabled={busy} aria-label={`Open ${x.name} alone`} onClick={() => void run('source.openAlone', { source: x.id })}>Open alone</Button>
        </li>
      ))}</ul>
      {sources.length > 1 && <Combine sources={sources} staged />}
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

  const staged = useApp((s) => isStaged(s)), { busy, error: failed } = useSources();
  const onFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const several = files.length > 1, over = !!useApp.getState().profile;
    // One file is opened, in the place of what is open. Several go beside what is open, or wait here to be combined.
    if (!several && !staged) return void loadDataset(files[0]);
    if (over) { useApp.setState({ choosing: false, error: null }); useSources.setState({ open: true }); }
    void addFiles([...files]).catch(() => {});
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
      {!staged && <Resume />}
      {(busy || failed) && ch === 'closed' && <div className="mb-3">{failed ? <p role="alert" className="border-l-2 border-bad pl-3 text-[13px] text-bad">{failed}</p> : <p role="status" className="text-[13px] text-muted">{busy}</p>}</div>}
      {staged ? <Staged onFiles={onFiles} /> : ch !== 'closed' ? <ClickHousePanel /> : (
        <div className="space-y-3">
          <input ref={picker} type="file" aria-label="Data file" multiple tabIndex={-1} accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => onFiles(e.target.files)} />
          <Source title="File" about={drag ? 'Drop one to open it, or several to combine them' : 'CSV, Parquet or JSON. Choose one, or several to combine, or drop them here'} active={drag} onClick={() => picker.current?.click()} />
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
      {choice && <DatasetPicker key={choice.repo} choice={choice} onOpen={(c, most) => void openDatasetPart(c, most)} onCancel={cancelDatasetChoice} />}
      {error && error !== clickHouseFailed && <p role="alert" className="mt-4 border-l-2 border-bad pl-3 text-[13px] text-bad">{error}</p>}
      {ch === 'closed' && !staged && <FromWorkspace />}
      {ch === 'closed' && !staged && (
        <p className="mt-6 text-[12px] text-muted">
          No data at hand? {PACKS.flatMap((p) => p.samples.map((x) => (
            <button key={x.url} type="button" className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-[3px] hover:decoration-ink" title={x.description} onClick={() => void loadDataset({ name: x.fileName, url: x.url }, p.id)}>Use {x.label.toLowerCase()}</button>
          )))}
        </p>
      )}
    </div>
  );
}
