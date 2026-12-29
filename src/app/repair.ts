// Putting the data of a draft right in place, once a checker sent it back: its sources open again, and what is made of
// them takes the place of the draft's rows when it is saved. It stays the same draft, with its charts and its history.
// Only who made it may, and what an engineer checks and signs is as before. Rows leave this browser only on Save.
import type { LeftOutColumn } from '../core/metadata';
import { mayIdentify, recordedLeftOut } from '../core/personal';
import { pipelineOf, trimmedOut, withEvery, withoutColumns, type OpenSource, type Pipeline } from '../core/pipeline';
import { isReturned, type DraftVersion } from '../core/stores';
import { buildPipeline, dropPipeline, dropSources, loadShared } from '../engine/duckdb';
import { docWithout, offerOf } from '../spec/promote';
import { myWorkKept, sourceKept } from './autosave';
import { useAccount, useWorkspace } from './person';
import { madeFromThis } from './products';
import { asOnly, land, openAgain, useSources } from './sources';
import { pack, tiles, useApp, type OpenProduct, type Repair } from './store';
import { stores } from './workspace';

const get = useApp.getState;
/** Whether this person may put the data of what is open right: their own draft, sent back to them. */
export const mayRepair = (p: OpenProduct | null, me = useAccount.getState().user?.id): p is OpenProduct & { kind: 'draft' } => p?.kind === 'draft' && isReturned(p.at) && p.at.author.userId === me;

type Had = { sources: OpenSource[]; pipeline: Pipeline; from: Repair['from'] };
/** The sources it was combined from, as the registry says: from this browser's copy of them, or the workspace's. All of them or none. */
async function fromSources(at: DraftVersion): Promise<Had | null> {
  const workspace = useWorkspace.getState().current!.id, list = await stores().metadata.listDatasets(workspace).catch(() => []);
  const p = list.find((d) => d.snapshot?.productId === at.productId && d.snapshot.sha256 === at.snapshots[0].sha256)?.pipeline;
  if (!p) return null;
  const sources: OpenSource[] = [];
  for (const src of p.sources) {
    const got = await openAgain(src, p.silver.find((x) => x.source === src.id)?.steps ?? [], await sourceKept(src).catch(() => null));
    if (!got) { await dropSources().catch(() => {}); return null; }
    sources.push(got);
  }
  return { sources, pipeline: p, from: 'sources' };
}
/** The file it was promoted from, with the columns that were left out, when it is still the person's own work here. */
async function fromFile(at: DraftVersion): Promise<Had | null> {
  const kept = await myWorkKept().catch(() => null), [d] = at.metadata.datasets;
  if (!kept || kept.combined || kept.profile.rows !== get().profile?.rows || !madeFromThis(at, kept)) return null;
  await loadShared(kept.data, kept.columns, 'src_kept');
  const x = await asOnly(kept.fileName, { ...(d.pulled ?? kept.pulled) }, kept.profile.columns, 'src_kept');
  return { sources: [x], pipeline: onlyOne(x), from: 'file' };
}
/** The rows the draft has. */
async function fromDraft(at: DraftVersion): Promise<Had> {
  const [d] = at.metadata.datasets, x = await asOnly(d.name, d.pulled ?? { from: 'product', at: at.updatedAt }, d.columns);
  return { sources: [x], pipeline: onlyOne(x), from: 'draft' };
}
const onlyOne = (x: OpenSource) => pipelineOf([x], { from: x.id, steps: [], grain: [] });

/** Opens the sources of the draft on screen. Nothing it shows changes yet. */
export async function startRepair() {
  const { product, repair } = get();
  if (repair) return;
  if (!mayRepair(product)) throw new Error('Only who made a draft can change its data, once it was sent back to them.');
  if (useSources.getState().busy) throw new Error('Wait until the last change is done.');
  useSources.setState({ busy: 'Opening its sources…', error: '', stopped: null, counts: {}, recipe: null });
  try {
    const { at } = product, { sources, pipeline, from } = await fromSources(at) ?? await fromFile(at) ?? await fromDraft(at), before = at.origin?.leftOut ?? [];
    const has = new Set(withEvery(pipeline).gold.columns.map((c) => c.name)), own = new Set(at.metadata.datasets[0].columns.map((c) => c.name));
    // What the draft has decides: a column that isn't in it was left out, whoever wrote that down.
    const leftOut = [...has].filter((n) => !own.has(n)), shown = withoutColumns(pipeline, new Set(leftOut)), report = await buildPipeline(shown);
    await dropPipeline();
    const now = get().product;
    if (now?.kind !== 'draft' || now.at.productId !== at.productId) throw new Error('Something else was opened meanwhile.');
    useApp.setState({ sources, combined: { pipeline: shown, report }, repair: { from, leftOut, gone: before.filter((c) => !has.has(c.name)), landed: false } });
    await dropSources(sources.map((x) => x.id));
  } catch (e) {
    if (!get().repair) await dropSources(get().sources.map((x) => x.id)).catch(() => {});
    useSources.setState({ error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally { useSources.setState({ busy: '' }); }
}

/** Every column the sources of the draft give, and whether each is in it. */
export function columnsNow({ combined, repair, profile } = get()): { name: string; type: string; personal: boolean; in: boolean; locked?: string }[] {
  if (!combined || !repair || !profile) return [];
  const out = new Set(repair.leftOut), needed = neededNow();
  return withEvery(combined.pipeline).gold.columns.map((c) => {
    const seen = profile.columns.find((x) => x.name === c.name);
    return { name: c.name, type: c.type, personal: !!(c.personal || (seen && mayIdentify(seen))), in: !out.has(c.name), ...(needed.has(c.name) ? { locked: needed.get(c.name) } : {}) };
  });
}
/** What the draft's definitions, filters, charts and questions read, with what reads each. */
function neededNow(): Map<string, string> {
  const s = get(), out = new Map<string, string>();
  if (!s.profile || !s.built) return out;
  const offer = offerOf({ pack: pack(), profile: s.profile, doc: s.history.present, tiles: tiles(), questions: s.reviewed });
  for (const c of offer.columns) if (c.locked) out.set(c.name, c.locked);
  for (const p of offer.parts) if (!p.stays) for (const n of p.needs) if (!out.has(n)) out.set(n, `“${p.title}” reads it`);
  return out;
}
/** Refuses rows that would leave a chart, a question or a definition of the draft without a column it reads. */
export function needsStay(columns: readonly string[]) {
  const has = new Set(columns), lost = [...neededNow()].filter(([n]) => !has.has(n));
  if (lost.length) throw new Error(`${lost.slice(0, 3).map(([n, why]) => `"${n}" can't be left out. ${why}`).join('. ')}. Change the draft first, or keep ${lost.length === 1 ? 'the column' : 'the columns'}.`);
}

/** Which columns stay out of the draft. Its rows are made again without them. */
export async function leaveOut(names: readonly string[]) {
  const { repair, combined, sources, history } = get();
  if (!repair || !combined) throw new Error('Open the sources of the draft first.');
  if (useSources.getState().busy) throw new Error('Wait until the last change is done.');
  const every = new Set(withEvery(combined.pipeline).gold.columns.map((c) => c.name)), unknown = names.find((n) => !every.has(n));
  if (unknown) throw new Error(`There is no column "${unknown}".`);
  useSources.setState({ busy: 'Making its rows again…', error: '', stopped: null });
  try {
    const kept = [...every].filter((n) => !names.includes(n));
    needsStay(kept);
    // Nothing that is stored names a column that isn't in it.
    const clean = docWithout(history.present, new Set(names), ''), present = { ...clean, layout: { ...clean.layout, header: history.present.layout.header } };
    useApp.setState({ repair: { ...repair, leftOut: [...names] }, history: { ...history, present } });
    await land(sources, combined.pipeline);
  } catch (e) {
    if (get().combined === combined) useApp.setState({ repair, history });
    useSources.setState({ error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally { useSources.setState({ busy: '' }); }
}
/** What is written beside the draft of the columns that aren't in it: names, and never a value. */
export const leftOutNow = ({ combined, repair } = get()): LeftOutColumn[] => {
  if (!combined || !repair) return [];
  const columns = withEvery(combined.pipeline).gold.columns;
  const fromRepair = [...repair.gone, ...repair.leftOut.map((name) => ({ name, ...(columns.find((c) => c.name === name)?.personal ? { personal: true as const } : {}) }))];
  return recordedLeftOut([], [], [...fromRepair, ...trimmedOut(combined.pipeline)]);
};
