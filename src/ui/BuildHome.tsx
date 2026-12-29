// Build before any data is open: what waits for somebody, and the datasets to build on. Each draft says where it comes
// from in a few words, so a checker knows what they are about to open.
import { useEffect, useState } from 'react';
import { useDraftFacts, type DraftFacts } from '../app/buildHome';
import { iMay, roleIn, useAccount, useWorkspace } from '../app/person';
import { loadProducts, useProducts } from '../app/products';
import { useApp } from '../app/store';
import { isTopDown, sincePills, verifiedPill, type Pill } from '../core/provenance';
import type { ProductLine } from '../core/stores';
import { loadDatasets, useSources } from '../app/sources';
import { run } from '../tools';
import { Registry } from './Datasets';
import { Button, cx } from './primitives';
import { useProductLines } from './Product';
import { Problem, useAct } from './Welcome';

/** @guide products 18 What waits in Build
 * With nothing open, [[Build]] lists what there is to do:
 *
 * - **Needs review:** the drafts of your workspace that you may read, the ones in review first. Each says where it comes from. **Unverified** means someone put several sources together and nobody has checked how. The words beside it say what changed since the version readers have, and whether a verified table is made of the same sources.
 * - **Curated datasets:** the tables that are kept for the workspace, raw, cleaned and published. Open one to build on it.
 */
export function BuildHome() {
  useProductLines();
  const { lines, loaded, problem } = useProducts(), { list } = useSources(), team = useWorkspace((s) => s.current), unopened = useApp((s) => s.error);
  useWorkspace(roleIn);
  useEffect(() => { void loadDatasets(); }, [team?.id]);
  const drafts = lines.filter((l) => l.draft).sort((a, b) => Number(!!b.draft!.submitted) - Number(!!a.draft!.submitted)), facts = useDraftFacts(drafts), waiting = drafts.filter((l) => l.draft!.submitted).length;
  const { busy, error, act } = useAct(), [opening, setOpening] = useState('');
  // A draft opened from here is looked over here, one sent back to you too.
  const open = (l: ProductLine) => { setOpening(l.id); void act(async () => { const r = await run('product.openDraft', { product: l.id }); if (r.ok) { useApp.setState({ buildHome: false }); await run('layout.openWorkspace', { workspace: 'build' }); } return r; }); };
  return (
    <div className="mx-auto w-full max-w-[1000px] px-6 py-10 max-sm:px-4">
      <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{waiting ? `${waiting} ${waiting === 1 ? 'draft waits' : 'drafts wait'} for a review` : drafts.length ? 'Nothing waits for a review' : 'Build'}</h1>
      <p className="mt-1 text-[13px] text-ink-2">Check what others will rely on, and keep the tables it is made of.</p>
      {(error || unopened) && <Problem>{error || unopened}</Problem>}
      <section aria-label="Needs review" className="mt-8">
        <h2 className="mb-2 text-[15px] font-semibold">Needs review</h2>
        {problem ? <p role="alert" className="text-[13px] text-ink-2">The drafts can't be listed. {problem} <button className="cursor-pointer underline" onClick={() => void loadProducts()}>Try again</button></p>
          : !loaded ? <p role="status" className="text-[13px] text-muted">Looking…</p>
          : !drafts.length ? <p className="border-y border-line py-4 text-[13px] text-ink-2">No drafts. {iMay('draft.create') ? 'Open your data in Explore and click Promote: the draft is listed here, for an Engineer to check.' : 'What an Analyst promotes is listed here.'} <button className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => void run('layout.openWorkspace', { workspace: 'explore' })}>Go to Explore</button></p>
          : <ul className="divide-y divide-line border-y border-line">{drafts.map((l) => <DraftRow key={l.id} line={l} facts={facts[l.id]} busy={busy} opening={busy && opening === l.id} onOpen={() => open(l)} />)}</ul>}
      </section>
      <section aria-label="Curated datasets" className="mt-10">
        <h2 className="mb-2 text-[15px] font-semibold">Curated datasets{!!list.length && <span className="ml-2 text-[12px] font-normal tabular-nums text-muted">{list.length}</span>}</h2>
        <Registry />
      </section>
    </div>
  );
}

const TONE: Record<Pill['tone'], string> = { same: 'bg-good-soft text-good', differs: 'bg-warn-soft text-warn', plain: 'bg-wash text-ink-2' };
export const Pills = ({ of }: { of: Pill[] }) => <>{of.map((p) => <span key={p.words} data-pill={p.tone} title={p.why} className={cx('rounded px-1.5 py-0.5 text-[11px] font-medium', TONE[p.tone])}>{p.words}</span>)}</>;

export function DraftRow({ line: l, facts, busy, opening, onOpen }: { line: ProductLine; facts?: DraftFacts; busy: boolean; opening: boolean; onOpen: () => void }) {
  const d = l.draft!, me = useAccount((s) => s.user?.id), list = useSources((s) => s.list), gold = facts && list.find((x) => x.snapshot?.productId === l.id && x.snapshot.sha256 === facts.sha256), verified = verifiedPill(gold, list), from = gold?.lineage.sources.map((x) => x.name) ?? [];
  const state = d.submitted ? 'In review' : d.returned ? 'To change' : 'Draft', mine = d.author.userId === me;
  return (
    <li data-draft={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-60 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="truncate text-[14px] font-medium">{l.title}</span><span className={cx('text-[12px]', d.submitted ? 'font-medium text-ink' : 'text-muted')}>{state}</span></p>
        <p className="mt-0.5 truncate text-[12px] text-muted">Version {d.version} by {mine ? 'you' : d.author.name}{from.length > 0 && ` · from ${from.join(', ')}`}</p>
        <p className="mt-1.5 flex min-h-5 flex-wrap gap-1.5">{isTopDown(gold) && <span data-unverified title="Several sources were put together, and nobody has checked how" className="rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn">Unverified</span>}{facts && <Pills of={[...sincePills(facts.since), ...(verified ? [verified] : [])]} />}</p>
      </div>
      <Button size="sm" variant={d.submitted && !mine ? 'primary' : 'default'} disabled={busy} aria-label={`${d.submitted ? 'Review' : 'Open'} ${l.title}`} onClick={onOpen}>{opening ? 'Opening…' : d.submitted ? 'Review' : 'Open'}</Button>
    </li>
  );
}
