// Data Products in the Workspace that is open: making a draft from the dashboard, opening one, saving, submitting and
// deleting it. Data leaves this browser only in `promoteNow`, and only the columns someone ticked.
import { create } from 'zustand';
import { DEFAULT_COPY_ROWS } from '../core/clickhouse';
import { MetadataError, toMetadata, type LeftOut, type Origin, type ProductMetadata } from '../core/metadata';
import { quoteIdent } from '../core/pack';
import type { ListedConnection, ProductContent, ProductLine } from '../core/stores';
import { writeSnapshot } from '../engine/duckdb';
import { notesSent, offerOf, promote, PromoteError, type Chosen, type Dashboard } from '../spec/promote';
import { madeWith } from '../spec/versions';
import { backToMyWork, pulledOf, saveNow } from './autosave';
import { startCopy } from './connection';
import { useWorkspace } from './person';
import { openProduct, pack, tiles, useApp, type OpenProduct, type State } from './store';
import { asked, stores } from './workspace';

export const useProducts = create<{ lines: ProductLine[]; connections: ListedConnection[]; /** Null until they are known. */ problem: string | null; loaded: boolean }>(() => ({ lines: [], connections: [], problem: null, loaded: false }));

const here = () => { const { current } = useWorkspace.getState(); if (!current) throw new Error('Open a workspace first.'); return current.id; };
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The products and servers this person may see. */
export async function loadProducts() {
  const workspace = here(), { metadata } = stores();
  try {
    const [lines, connections] = await Promise.all([metadata.listProducts(workspace), metadata.listConnections(workspace)]);
    useProducts.setState({ lines, connections, problem: null, loaded: true });
  } catch (e) { useProducts.setState({ problem: said(e) }); }
}

// ---------- Promoting ----------

/** What is on screen, with the questions whose answers say how they are worked out. */
export function dashboardNow(): Dashboard {
  const s = useApp.getState();
  if (!s.profile || !s.built) throw new Error('Open some data first.');
  return {
    pack: pack(), profile: s.profile, doc: s.history.present, tiles: tiles(),
    questions: Object.values(s.answers).filter((a) => a.status === 'done' && a.spec).map((a) => ({ id: a.id, ...a.spec! })),
  };
}
export const offerNow = () => offerOf(dashboardNow());

export interface Prepared { metadata: ProductMetadata; leftOut: LeftOut[]; file: Uint8Array; rows: number; origin: Origin }
let ready: { for: string; doc: unknown; prepared: Prepared } | null = null;
/** The same choice on the same dashboard. */
const keyOf = (c: Chosen, s: State) => JSON.stringify([c.title.trim(), [...c.columns].sort(), [...c.parts].sort(), s.profile?.fingerprint, Object.keys(s.answers)]);

/** Writes the snapshot and the metadata in this browser, to show exactly what would be uploaded. Nothing is sent. */
export async function prepare(chosen: Chosen, onProgress?: (text: string) => void): Promise<Prepared> {
  const s = useApp.getState(), from = dashboardNow(), key = keyOf(chosen, s);
  if (ready?.for === key && ready.doc === from.doc) return ready.prepared;
  const source = { made: madeWith(from.pack), name: s.fileName };
  // Said before any row is copied, when something that was left out can't be.
  promote(from, chosen, { ...source, columns: from.profile.columns });
  let total: number | undefined;
  const copy = s.liveSql ? await startCopy(`SELECT ${chosen.columns.map(quoteIdent).join(', ')} FROM (\n${s.liveSql}\n)`, DEFAULT_COPY_ROWS) : undefined;
  const { data, columns, rows } = await writeSnapshot(chosen.columns, copy && { ...copy, onProgress });
  if (copy && rows >= DEFAULT_COPY_ROWS) total = await copy.countAll().catch(() => undefined);
  const { pulled } = pulledOf(s);
  // Live rows are read again now, and so are what is true now.
  const when = pulled && copy ? { ...pulled, at: new Date().toISOString() } : pulled;
  const made = promote(from, chosen, { ...source, columns, ...(when ? { pulled: { ...when, ...(total && total > rows ? { totalRows: total } : {}) } } : {}) });
  const notes = notesSent(from.tiles, chosen.parts);
  const origin: Origin = { ...(notes ? { notes } : {}), ...(s.pulled?.address ? { address: s.pulled.address } : {}), ...(s.pulled?.query ? { query: s.pulled.query } : {}) };
  const prepared = { ...made, file: new Uint8Array(await data.arrayBuffer()), rows, origin };
  if (useApp.getState().history.present !== from.doc) throw new PromoteError('The dashboard changed while its data was copied. Try again.');
  ready = { for: key, doc: from.doc, prepared };
  return prepared;
}

/** Uploads what was chosen, as a draft: a new product, or the next version of `productId`. */
export async function promoteNow(chosen: Chosen, productId?: string) {
  const workspace = here(), { metadata: store, snapshots } = stores(), { metadata, file, origin } = await prepare(chosen);
  const saved = await snapshots.save(workspace, file);
  const content: ProductContent = { metadata, snapshots: [{ datasetId: 'main', ...saved }], origin };
  try {
    const made = await store.createDraft(asked(), workspace, content, productId);
    ready = null;
    await loadProducts();
    return made;
  } catch (e) {
    // The same bytes may be another version's, and then they stay.
    await snapshots.delete(workspace, saved.sha256).catch(() => {});
    throw e;
  }
}

// ---------- An open draft or version ----------

const titleIn = (m: ProductMetadata) => m.layout.header?.title || m.datasets[0].name;

async function openIt(title: string, get: () => Promise<OpenProduct>) {
  const workspace = here(), before = useApp.getState().product;
  await saveNow(); // What is open now is the person's own work.
  await openProduct(title, async () => {
    const product = await get();
    return { product, data: await stores().snapshots.open(workspace, product.at.snapshots[0].sha256) };
  });
  const s = useApp.getState();
  // It could not be opened: the person's own work comes back, and the reason stays.
  if (!s.product && s.phase === 'empty') { const { error } = s; await backToMyWork(); useApp.setState({ error }); }
  const open = useApp.getState();
  if (!open.product || open.product === before) throw new Error(open.error ?? 'It couldn\'t be opened. The conversation says why.');
}
const nameOf = (id: string) => useProducts.getState().lines.find((l) => l.id === id)?.title ?? 'the Data Product';

export const openDraft = (id: string) => openIt(nameOf(id), async () => { const at = await stores().metadata.getDraft(id); return { kind: 'draft', at, title: titleIn(at.metadata) }; });
export const openPublished = (id: string, version?: number) => openIt(nameOf(id), async () => { const at = await stores().metadata.getPublished(id, version); return { kind: 'published', at, title: titleIn(at.metadata) }; });

export const draftNow = () => { const { product } = useApp.getState(); if (product?.kind !== 'draft') throw new Error('Open a draft first.'); return product.at; };

/** The draft as it is on screen. The data and its columns stay the ones it was made with. */
export function contentNow(s: Pick<State, 'product' | 'history' | 'reviewed'> = useApp.getState()): { metadata: ProductMetadata; leftOut: LeftOut[] } | null {
  if (s.product?.kind !== 'draft') return null;
  const { metadata: m } = s.product.at;
  return toMetadata({ made: m.made, dataset: m.datasets[0], doc: s.history.present, tiles: tiles(), questions: s.reviewed });
}
/** What saving the open draft unchanged would write: opening it fills in what an older draft leaves out. */
let saved: { of: unknown; text: string } | null = null;
/** Whether the draft on screen differs from the one saved. Asked first as it opens. */
export function hasChanges(s: Pick<State, 'product' | 'history' | 'reviewed'> = useApp.getState()): boolean {
  if (s.product?.kind !== 'draft') return false;
  const { at } = s.product;
  try {
    const text = JSON.stringify(contentNow(s)!.metadata);
    if (saved?.of !== at) saved = { of: at, text };
    return text !== saved.text;
  } catch (e) { if (e instanceof MetadataError) return true; throw e; }
}

const refreshed = (at: OpenProduct['at']) => useApp.setState((s) => (s.product?.kind === 'draft' ? { product: { ...s.product, at: at as never, title: titleIn(at.metadata) } } : {}));

export async function saveDraft() {
  const at = draftNow(), { metadata, leftOut } = contentNow()!;
  await stores().metadata.saveDraft(asked(), at, { metadata, snapshots: at.snapshots });
  const next = await stores().metadata.getDraft(at.productId);
  saved = { of: next, text: JSON.stringify(metadata) };
  refreshed(next);
  await loadProducts();
  return { leftOut };
}

export async function submitDraft() {
  const at = draftNow();
  if (hasChanges()) throw new Error('Save your changes first.');
  await stores().metadata.submitForReview(asked(), at);
  refreshed(await stores().metadata.getDraft(at.productId));
  await loadProducts();
}

/** A draft and its data. One that is open closes. */
export async function deleteDraft(id: string) {
  const { product } = useApp.getState(), open = product?.kind === 'draft' && product.at.productId === id ? product.at : null;
  await stores().metadata.deleteDraft(asked(), open ?? await stores().metadata.getDraft(id));
  if (open) await backToMyWork();
  await loadProducts();
}

export const closeProduct = () => backToMyWork();

// ---------- Servers listed for everyone ----------

export async function addConnection(name: string, url: string) { await stores().metadata.addConnection(asked(), here(), { name, url }); await loadProducts(); }
export async function removeConnection(id: string) { await stores().metadata.removeConnection(asked(), here(), id); await loadProducts(); }
