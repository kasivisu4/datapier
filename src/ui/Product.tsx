// Data Products on screen: the list in the menu, what a workspace offers on the start page, and the bar over an open draft.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { hasChanges, loadProducts, madeFromThis, useProducts } from '../app/products';
import { iMay, roleIn, useAccount, useWorkspace } from '../app/person';
import { PublishDialog } from './Checking';
import { RequestChangesDialog, SubmitDialog } from './VersionReview';
import { useApp } from '../app/store';
import { LOCAL } from '../app/workspace';
import { useConnection } from '../app/connection';
import { safeToLeave, useDraftKept, useKept } from '../app/draftAutosave';
import { mayRepair } from '../app/repair';
import { isReturned, isReworked, type DraftVersion, type ProductLine } from '../core/stores';
import { isExpired } from '../core/expiry';
import { useExpiry } from '../app/expiry';
import { askRefresh } from '../app/refresh';
import { loadDatasets, useSources } from '../app/sources';
import { LAYER_INFO } from '../core/registry';
import { tabOf } from '../core/workspaces';
import { run } from '../tools';
import { expiredWords } from './Expiry';
import { day, useTrust } from './Trust';
import { productLink } from '../core/share';
import { appUrl } from '../engine/duckdb';
import { Icon } from './icons';
import { Button, cx, useDismiss } from './primitives';
import { field, linkMuted, link as linkStyle } from './startStyle';
import { Problem, useAct } from './Welcome';

/** @guide products 10 Work on a draft
 * Drafts are in the menu on the left, under Data Products. A draft opens in [[Build]], on the data it was made with, while your own work waits.
 *
 * - Its definitions and checks are in [[Build]], and its charts and words in [[Explore]]. Change them as you would your own, then [[Save changes]].
 * - [[Submit for review…]] tells the Engineers it is ready. If they ask for changes, [it comes back to you in Explore](products#ask-for-changes).
 * - Once it is sent back to you, [[Edit its data here]] opens its sources: clean them, replace a file, or choose which columns are in it, right in the draft.
 * - [[Preview]] shows it as a Viewer will see it. It is in the ⋯ menu, with [[Delete draft]], which removes it and its uploaded data. An Analyst deletes their own, and an Owner any.
 * - [[Close]] goes back to your own work.
 *
 * If someone else saved it while you worked, your save is refused, so that neither change is lost unseen.
 */

/** Asked again when the person comes back to the tab, for what others published meanwhile. */
export function useProductLines() {
  const workspace = useWorkspace((s) => s.current?.id), role = useWorkspace((s) => s.current?.role);
  useEffect(() => {
    if (!workspace) return;
    const look = () => { if (document.visibilityState === 'visible') void loadProducts(); };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [workspace, role]);
}

interface Entry { key: string; id: string; title: string; says: string; draft: boolean; /** Past its expiry date. */ past?: boolean }
/** One line for what can be read, and one for a draft. */
const entriesOf = (lines: ProductLine[], sentBack: DraftVersion[] = []): Entry[] => lines.flatMap((l) => {
  const live = l.versions.find((v) => v.state === 'published');
  return [
    ...(live ? [{ key: l.id, id: l.id, title: l.title, says: `v${live.version}${l.questions ? ` · ${l.questions} to answer` : ''}`, draft: false, past: isExpired(l.expiresOn) }] : []),
    ...(l.draft ? [{ key: `${l.id}-draft`, id: l.id, title: l.title, says: l.draft.submitted ? 'In review' : l.draft.returned ? (sentBack.some((d) => d.productId === l.id && isReworked(d)) ? 'To submit' : 'To change') : 'Draft', draft: true }] : []),
  ];
});
const openEntry = (e: Entry) => (e.draft ? run('product.openDraft', { product: e.id }) : run('product.open', { product: e.id }));

/** Asks before a change to an open draft is lost: one this browser can't keep. */
function useLeave() {
  const [to, setTo] = useState<Entry | null>(null);
  const { busy, error, act } = useAct();
  const go = (e: Entry) => { setTo(null); void act(() => openEntry(e)); };
  // What is kept in this browser is there when the draft opens again, so nobody is asked.
  return { busy, error, to, cancel: () => setTo(null), go, open: (e: Entry) => void safeToLeave().then((safe) => (safe ? go(e) : setTo(e))) };
}

/** In the menu. */
export function ProductsNav({ wide, onGo }: { wide: boolean; onGo: () => void }) {
  useProductLines();
  const { lines, sentBack, problem, loaded } = useProducts(), product = useApp((s) => s.product), loading = useApp((s) => s.phase === 'loading');
  const entries = entriesOf(lines, sentBack), leave = useLeave();
  if (!wide) return <span className="flex h-9 items-center justify-center text-muted" title={`Data Products: ${entries.length || 'none yet'}. Open the menu to see them`}><Icon name="products" /></span>;
  return (
    <>
      <p id="products-title" className="px-2.5 text-[12px] text-ink-2">Data Products</p>
      {problem ? <p role="alert" className="mt-1.5 px-2.5 text-[12px] text-muted">They can't be listed. {problem} <button className="cursor-pointer underline" onClick={() => void loadProducts()}>Try again</button></p>
        : !entries.length && <p className="mt-1.5 px-2.5 text-[12px] text-muted">{loaded ? 'None yet' : 'Loading…'}</p>}
      <ul aria-labelledby="products-title" className="mt-1 max-h-64 overflow-y-auto">
        {entries.map((e) => {
          const here = product?.at.productId === e.id && (product.kind === 'draft') === e.draft;
          return (
            <li key={e.key}>
              <button disabled={loading || leave.busy} aria-current={here || undefined} title={e.draft ? `Open the draft of ${e.title}` : `Open ${e.title}`} onClick={() => { if (here) return; onGo(); leave.open(e); }}
                className={cx('flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[13px] disabled:cursor-default disabled:opacity-50', here ? 'bg-panel font-medium text-ink' : 'text-ink-2 hover:bg-wash hover:text-ink')}>
                <span className="min-w-0 flex-1 truncate">{e.title}</span><span className="shrink-0 text-[12px] font-normal text-muted">{e.past && <span data-out-of-date className="text-bad">Out of date · </span>}{e.says}</span>
              </button>
              {leave.to?.key === e.key && <div role="alert" className="px-2.5 pb-2 text-[12px] text-ink-2">Your changes to this draft aren't saved, and this browser can't keep them.<div className="mt-1 flex gap-1.5"><Button size="sm" variant="danger" onClick={() => leave.go(e)}>Discard them</Button><Button size="sm" variant="ghost" onClick={leave.cancel}>Stay</Button></div></div>}
            </li>
          );
        })}
      </ul>
      {leave.error && <p role="alert" className="px-2.5 pt-1 text-[12px] text-bad">{leave.error}</p>}
    </>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** In Explore, over someone's own dashboard and on its start page: what a checker sent back to them, why, and the ways on. */
export function SentBack() {
  const sentBack = useProducts((s) => s.sentBack), data = useApp((s) => s.profile), fileName = useApp((s) => s.fileName), built = useApp((s) => s.built);
  useWorkspace(roleIn);
  const { busy, error, act } = useAct();
  if (!sentBack.length || !iMay('draft.create')) return null;
  return (
    <section aria-label="Sent back to you" className={cx(BAR, 'max-h-[40vh] divide-y divide-line overflow-y-auto')}>
      {sentBack.map((d) => {
        const title = d.metadata.layout.header?.title || d.metadata.datasets[0].name, fixed = isReworked(d), here = !!data && built && madeFromThis(d, { profile: data, fileName });
        return (
          <div key={d.productId} data-sent-back={d.productId} className="py-2 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className="min-w-0 flex-1 text-ink-2"><b className="font-medium text-ink">{fixed ? `“${title}” is changed, and not submitted yet` : `“${title}” was sent back to you`}</b> · {d.changes!.by.userId === d.author.userId ? 'You' : d.changes!.by.name} asked for changes · {when(d.changes!.at)}</p>
              <span className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant={fixed || !here ? 'primary' : 'default'} disabled={busy} onClick={() => void act(() => run('product.openDraft', { product: d.productId }))}>{fixed ? 'Open it to submit' : 'Open the draft'}</Button>
                {here && <Button size="sm" variant={fixed ? 'default' : 'primary'} disabled={busy} onClick={() => useApp.setState({ promoteOpen: true, promoteTo: d.productId })}>Promote again…</Button>}
              </span>
            </div>
            <p className="mt-0.5 whitespace-pre-wrap break-words">{d.changes!.note}</p>
            {!fixed && <p className="mt-0.5 text-[12px] text-muted">{here ? 'Fix it on this dashboard and promote it again, or open the draft to change it there: its charts, its words or its data. Either way it stays the same Data Product.' : 'Open the draft to change its charts, its words or its data. It stays the same Data Product.'}</p>}
          </div>
        );
      })}
      {error && <Problem>{error}</Problem>}
    </section>
  );
}

/** What is said of what is open, and what can be done with it. Explore and Brief have it over the page, Build in its one bar. */
export interface BarParts {
  /** What it is, for a screen reader. */
  label: string;
  says: ReactNode;
  /** The same in a few words, for a bar that has the name already. */
  brief: ReactNode;
  actions: ReactNode;
  /** What needs an answer: an error, what a checker asked for, a question before something is lost. */
  under: ReactNode;
}
type Draw = (p: BarParts) => ReactNode;

/** Over an open draft: whose it is, whether it is saved, and what can be done with it. */
export function ProductBar() {
  const product = useApp((s) => s.product), preview = useWorkspace((s) => s.asViewer);
  if (preview) return <PreviewBar />;
  return product && <ProductParts>{(p) => (
    <section aria-label={p.label} className={BAR}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><p className="min-w-0 flex-1 text-ink-2">{p.says}</p><span className="flex flex-wrap items-center gap-2">{p.actions}</span></div>
      {p.under}
    </section>
  )}</ProductParts>;
}
export function ProductParts({ children }: { children: Draw }) {
  const product = useApp((s) => s.product);
  return product?.kind === 'draft' ? <DraftParts key={product.at.productId}>{children}</DraftParts> : product ? <PublishedParts>{children}</PublishedParts> : null;
}

const BAR = 'border-b border-line bg-accent-soft px-6 py-2 text-[13px] max-sm:px-4';
/** Over the preview, which is otherwise exactly what a Viewer gets. */
function PreviewBar() {
  return (
    <section aria-label="Preview" className={cx(BAR, 'flex flex-wrap items-center gap-3')}>
      <p className="min-w-0 flex-1 text-ink-2"><b className="font-medium text-ink">Preview</b> · What a Viewer will see once it is published. Nobody else sees this, and what you try here isn't kept.</p>
      <Button size="sm" onClick={() => void run('product.preview', { on: false })}>End preview</Button>
    </section>
  );
}

/** What is done now and then, one click away. Never a menu in a menu. */
export function More({ label, items }: { label: string; items: { says: string; title?: string; bad?: boolean; off?: boolean; act: () => void }[] }) {
  const [open, setOpen] = useState(false), box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  if (!items.length) return null;
  return (
    <span ref={box} className="relative">
      <button type="button" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-wash hover:text-ink">⋯</button>
      {open && <span className="menu absolute right-0 top-8 z-40 block min-w-44 p-1">{items.map((x) => <button key={x.says} type="button" title={x.title} disabled={x.off} onClick={() => { setOpen(false); x.act(); }} className={cx('flex h-8 w-full cursor-pointer items-center whitespace-nowrap rounded-md px-2.5 text-left text-[13px] hover:bg-wash disabled:cursor-default disabled:opacity-50', x.bad ? 'text-bad' : 'text-ink')}>{x.says}</button>)}</span>}
    </span>
  );
}

/** Over a published version: which one it is, and the ways on from it. */
function PublishedParts({ children }: { children: Draw }) {
  const product = useApp((s) => s.product)!, line = useProducts((s) => s.lines.find((l) => l.id === product.at.productId));
  useWorkspace(roleIn);
  const { busy, error, act } = useAct(), trust = useTrust(), expiry = useExpiry(), reading = useApp((s) => s.workspace === 'brief'), [copied, setCopied] = useState(false);
  const team = useWorkspace((s) => s.current?.id);
  if (product.kind !== 'published') return null;
  // A public one of another workspace is only read.
  const gone = line?.versions.some((v) => v.version === product.at.version && v.state !== 'published');
  const ours = product.at.workspaceId === team;
  const copy = () => void navigator.clipboard.writeText(productLink(appUrl(''), product.at.productId)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  const changed = trust.kind !== 'verified', { at } = product, live = line?.versions.find((v) => v.state === 'published')?.version, by = `verified by ${at.publishedBy.name} on ${day(at.publishedAt)}`;
  const notes = <>{gone ? <span className="text-warn"> · Withdrawn: it can't be opened again</span> : live && live !== at.version && <span className="text-warn"> · Version {live} is the newest</span>}{expiry.past && <span data-out-of-date className="text-bad"> · {expiredWords(expiry.on!)}</span>}</>;
  return children({
    label: 'Published version',
    says: <>{changed ? <><b className="font-medium text-ink">Changed on your screen</b> · Nobody else sees this</> : <><b className="font-medium text-ink">Version {at.version}</b>{reading ? ' · What you change stays on your screen' : ` · ${by}`}</>}{notes}</>,
    brief: <>{changed ? 'Changed on your screen' : <>Version {at.version} · {by}</>}{notes}</>,
    actions: <>
      {changed && <Button size="sm" disabled={busy} onClick={() => void act(() => run('product.open', { product: at.productId, version: at.version }))}>Show it as published</Button>}
      {!gone && !LOCAL && <Button size="sm" variant="ghost" title="It opens for the people who may read this" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>}
      {ours && !gone && iMay('review.record') && (!line?.draft || line.draft.returned) && <Button size="sm" disabled={busy} title="Read the data again, or give a new file, as a draft of the next version" onClick={() => askRefresh(at.productId)}>Refresh data…</Button>}
      {ours && iMay('draft.create') && (line?.draft
        ? <Button size="sm" disabled={busy} onClick={() => void act(() => run('product.openDraft', { product: at.productId }))}>Open the draft of v{line.draft.version}</Button>
        : <Button size="sm" disabled={busy} title="Readers see no change until it is published" onClick={() => void act(() => run('product.nextVersion', {}))}>{busy ? 'Starting it…' : 'Edit in a new version'}</Button>)}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('product.close', {})}>Close</Button>
    </>,
    under: error && <Problem>{error}</Problem>,
  });
}

function DraftParts({ children }: { children: Draw }) {
  const product = useApp((s) => s.product)!, history = useApp((s) => s.history), reviewed = useApp((s) => s.reviewed), me = useAccount((s) => s.user?.id), repair = useApp((s) => s.repair);
  useWorkspace(roleIn);
  const [open, setOpen] = useState<'submit' | 'publish' | 'return' | null>(null), publishes = iMay('version.publish'), sendsBack = iMay('review.record');
  const [asking, setAsking] = useState<'delete' | 'close' | null>(null), [said, setSaid] = useState('');
  const { busy, error, act } = useAct(), inBuild = useApp((s) => s.workspace === 'build'), onData = useApp((s) => s.workspace === 'build' && tabOf(s.panel) === 'datasets'), place = useApp((s) => s.workspace), kept = useDraftKept();
  const changed = useMemo(() => hasChanges({ product, history, reviewed, repair }), [product, history, reviewed, repair]), here = kept.of === product.at.productId ? kept : null, safe = here?.status === 'saved';
  // Closing the tab would lose them, unless this browser keeps them.
  useEffect(() => {
    if (!changed || safe) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [changed, safe]);
  if (product.kind !== 'draft') return null;
  const at = product.at, own = at.author.userId === me, may = (what: 'draft.save' | 'draft.submit' | 'draft.delete') => iMay(what, { own });
  const returned = isReturned(at), who = at.changes?.by.userId === me ? 'You' : at.changes?.by.name;
  const save = () => run('product.saveDraft', {}).then((r) => {
    const out = r.ok ? (r.result as { leftOut: unknown[] }).leftOut.length : 0;
    if (r.ok) setSaid(out ? `Saved, without ${out === 1 ? 'one chart or note' : `${out} charts or notes`} that can't be in a Data Product.` : 'Saved.');
    return r;
  });
  const close = () => void safeToLeave().then((ok) => { if (ok) void run('product.close', {}); else setAsking('close'); });
  const fixData = () => act(() => run('product.repair', {})).then((ok) => { if (ok) void run('layout.openPanel', { panel: 'datasets' }); });
  const keeps = !changed ? '' : safe ? ' · kept in this browser' : here?.status === 'partly' ? ". The new rows are too large to keep in this browser" : here?.status === 'failed' ? ". This browser can't keep them" : '';
  const status = <span role="status" className="text-muted">{busy ? 'Working…' : changed ? `Changes not saved${keeps}${at.submitted ? '. Saving them takes the draft out of review' : ''}` : (!at.submitted && said) || (at.submitted ? 'Waiting for an Engineer to check it' : `Saved ${when(at.updatedAt)}`)}</span>;
  return children({
    label: 'Draft',
    says: <><b className="font-medium text-ink">Draft of version {at.version}</b> by {own ? 'you' : at.author.name} · {status}</>,
    brief: <>v{at.version} by {own ? 'you' : at.author.name} · {status}</>,
    actions: <>
      {changed && may('draft.save') && <Button size="sm" variant="primary" disabled={busy} title={at.submitted ? 'It has to be submitted again after that' : undefined} onClick={() => void act(save)}>Save changes</Button>}
      {at.submitted && !changed && sendsBack && <Button size="sm" disabled={busy} onClick={() => setOpen('return')}>Request changes…</Button>}
      {at.submitted && !changed && publishes && <Button size="sm" variant="primary" disabled={busy} onClick={() => setOpen('publish')}>Approve & Publish…</Button>}
      {!at.submitted && !changed && may('draft.submit') && <Button size="sm" variant="primary" disabled={busy} onClick={() => setOpen('submit')}>Submit for review…</Button>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={close}>Close</Button>
      <More label="More for this draft" items={[
        { says: 'Preview', title: changed ? 'Save your changes first' : 'See it as a Viewer will', off: busy || changed, act: () => void act(() => run('product.preview', { on: true })) },
        ...(changed ? [{ says: 'Discard my changes', off: busy, act: () => void act(() => run('product.discard', {})) }] : []),
        ...(may('draft.delete') ? [{ says: 'Delete draft', bad: true, off: busy, act: () => setAsking('delete') }] : []),
      ]} />
    </>,
    under: <>
      {asking === 'delete' && <p role="alert" className="mt-2 flex flex-wrap items-center gap-2">Delete this draft and its uploaded data? This can't be undone.
        <Button size="sm" variant="danger" disabled={busy} onClick={() => void act(() => run('product.deleteDraft', { product: at.productId }))}>Delete draft</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(null)}>Keep it</Button></p>}
      {asking === 'close' && <p role="alert" className="mt-2 flex flex-wrap items-center gap-2">Your changes aren't saved, and this browser can't keep them.
        <Button size="sm" variant="danger" onClick={() => void run('product.close', { discard: true })}>Discard them</Button><Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Stay</Button></p>}
      {here?.found && (here.found === 'other' || changed) && <p data-kept={here.found} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-2 text-ink-2">{here.found === 'back' ? `Your changes from ${when(new Date(here.when).toISOString())} are back. Nobody else sees them until you save.` : `Someone saved this draft after you changed it here, ${when(new Date(here.when).toISOString())}. You see theirs.`}
        <span className="flex gap-2">{here.found === 'other' && <Button size="sm" disabled={busy} onClick={() => void act(() => useKept().then(() => ({ ok: true })))}>Use my changes</Button>}<Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => run('product.discard', {}))}>Discard my changes</Button></span></p>}
      {error && <Problem>{error}</Problem>}
      {at.changes && (returned || at.submitted) && (
        <div data-changes className="mt-2 border-t border-line pt-2"><p className="text-ink-2">{returned ? <b className="font-medium text-ink">{who} asked for changes</b> : `${who} asked for changes before`} · {when(at.changes.at)}</p><p className="mt-0.5 max-h-24 overflow-y-auto whitespace-pre-wrap break-words">{at.changes.note}</p>
          {returned && !own && <p className="mt-1 text-[12px] text-muted">{at.author.name} sees this in Explore, and can change the draft or promote it again.</p>}
          {returned && own && <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {place !== 'explore' && <Button size="sm" onClick={() => void run('layout.openWorkspace', { workspace: 'explore' })}>Fix it in Explore</Button>}
            {mayRepair(product, me) && !onData && <Button size="sm" disabled={busy} title="Its sources, their cleaning and which columns are in it" onClick={() => void (repair ? run('layout.openPanel', { panel: 'datasets' }) : fixData())}>Edit its data here</Button>}
            <p className="text-[12px] text-muted">{inBuild ? 'Or ' : 'You can also '}<button className="cursor-pointer text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={close}>go back to your own dashboard</button> and promote it again.</p>
          </div>}</div>
      )}
      {open === 'submit' && <SubmitDialog draft={at} onClose={() => setOpen(null)} />}
      {open === 'publish' && <PublishDialog onClose={() => setOpen(null)} />}
      {open === 'return' && <RequestChangesDialog draft={at} onClose={() => setOpen(null)} />}
    </>,
  });
}

// ---------- The start page ----------

/** What the workspace offers: published Data Products, and servers an engineer listed. */
export function FromWorkspace() {
  const { lines, connections, problem } = useProducts(), team = useWorkspace((s) => s.current?.name), lists = iMay('connection.list');
  const [adding, setAdding] = useState(false), [removing, setRemoving] = useState('');
  const { busy, error, act } = useAct();
  const entries = entriesOf(lines).filter((e) => !e.draft), here = useWorkspace((s) => s.current?.id);
  // Gold is listed above them as its Data Product. Only who may open the others is told of them.
  const datasets = useSources((s) => s.list).filter((d) => d.file);
  useEffect(() => { void loadDatasets(); }, [here]);
  const connect = (url: string) => {
    const { address } = useConnection.getState();
    // The person's own sign-in is kept for the same server. For another one, they are asked.
    useConnection.setState({ step: 'connect', failed: '', offered: address?.url === url ? null : url });
  };
  if (!problem && !entries.length && !connections.length && !datasets.length && !lists) return null;
  const row = 'flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-2 text-left text-[13px] hover:bg-wash';
  return (
    <section aria-labelledby="from-workspace" className="mt-8">
      <div className="mb-3 flex items-baseline justify-between gap-4"><h2 id="from-workspace" className="text-[16px] font-semibold">From your workspace</h2><p className="truncate text-[12px] text-muted">{team}</p></div>
      {problem && <Problem>{problem}</Problem>}
      {!!(entries.length || connections.length || datasets.length) && (
        <ul className="card divide-y divide-line overflow-hidden">
          {entries.map((e) => <li key={e.key}><button className={row} disabled={busy} onClick={() => void act(() => openEntry(e))}><span className="min-w-0 flex-1 truncate font-medium">{e.title}</span><span className="text-[12px] text-muted">{e.past && <span className="text-bad">Out of date · </span>}Data Product · {e.says}</span></button></li>)}
          {datasets.map((d) => <li key={d.id}><button className={row} disabled={busy} onClick={() => void act(() => run('source.open', { dataset: d.id }))}><span className="min-w-0 flex-1 truncate font-medium">{d.name}</span><span className="shrink-0 text-[12px] text-muted">{LAYER_INFO[d.layer].label} dataset</span></button></li>)}
          {connections.map((c) => (
            <li key={c.id} className="flex items-center">
              {removing === c.id ? (
                <span role="alert" className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2 text-[13px]">Take {c.name} off the list for everyone?
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void act(() => run('product.removeConnection', { connection: c.id })).then(() => setRemoving(''))}>Remove</Button><Button size="sm" variant="ghost" onClick={() => setRemoving('')}>Keep</Button></span>
              ) : <>
                <button className={row} onClick={() => connect(c.url)}><span className="min-w-0 flex-1"><span className="block truncate font-medium">{c.name}</span><span className="block truncate font-mono text-[12px] text-muted">{new URL(c.url).host}</span></span><span className="shrink-0 text-[12px] text-muted">ClickHouse · your own sign-in</span></button>
                {lists && <Button size="sm" variant="ghost" className="mr-2" aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c.id)}>Remove</Button>}
              </>}
            </li>
          ))}
        </ul>
      )}
      {error && <Problem>{error}</Problem>}
      {lists && (adding ? <ListServer onDone={() => setAdding(false)} /> : <button type="button" className={cx(linkStyle, 'mt-1')} onClick={() => setAdding(true)}>List a ClickHouse server…</button>)}
    </section>
  );
}

/** @guide data 45 From your workspace
 * Under your own data, the start page lists what the people in your workspace share: published Data Products, the datasets you may open, and ClickHouse servers.
 *
 * An Engineer lists a server with [[List a ClickHouse server…]]: a name and its address. DataPier stores nothing else, so each person signs in to it with their own user and password.
 */
function ListServer({ onDone }: { onDone: () => void }) {
  const own = useConnection((s) => s.address?.url ?? '');
  const [name, setName] = useState(''), [url, setUrl] = useState(own);
  const { busy, error, act } = useAct();
  const add = async (e: FormEvent) => { e.preventDefault(); if (await act(() => run('product.addConnection', { name: name.trim(), url: url.trim() }))) onDone(); };
  return (
    <form onSubmit={(e) => void add(e)} className="card mt-3 p-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_1.6fr]">
        <label className="text-[13px] font-medium">Name<input autoFocus value={name} maxLength={100} placeholder="Orders" onChange={(e) => setName(e.target.value)} className={cx(field, 'mt-1.5 font-normal')} /></label>
        <label className="text-[13px] font-medium">Address<input value={url} maxLength={300} spellCheck={false} placeholder="https://clickhouse.example.com:8443" onChange={(e) => setUrl(e.target.value)} className={cx(field, 'mt-1.5 font-mono font-normal')} /></label>
      </div>
      <p className="mt-2 text-[12px] text-muted">Everyone in the workspace sees the name and the address. Each signs in with their own user and password, which DataPier doesn't store for them here.</p>
      {error && <Problem>{error}</Problem>}
      <div className="mt-3 flex gap-3"><Button type="submit" variant="primary" disabled={busy || !name.trim() || !url.trim()}>{busy ? 'Listing it…' : 'List it'}</Button><button type="button" className={linkMuted} onClick={onDone}>Cancel</button></div>
    </form>
  );
}
