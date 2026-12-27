// Data Products in the Workspace that is open: making a draft from the dashboard, opening one, saving, submitting,
// sending back, promoting again, publishing and deleting it. Data leaves this browser only in `promoteNow`, and only the columns someone ticked.
import { create } from 'zustand';
import { DEFAULT_COPY_ROWS } from '../core/clickhouse';
import { MetadataError, toMetadata, type LeftOut, type Origin, type ProductMetadata, type Pulled } from '../core/metadata';
import { quoteIdent } from '../core/pack';
import { productIdIn, productLink } from '../core/share';
import { isAssumed } from '../core/brief';
import { isBlock, type Tile } from '../core/layout';
import { mayIdentify } from '../core/personal';
import { makeReview, type Submission } from '../core/reviewArtifact';
import { isReturned, isReworked, StoreError, type DraftVersion, type ListedConnection, type ProductContent, type ProductLine, type ReviewItem } from '../core/stores';
import { needsLine } from '../core/takeaway';
import { query, writeSnapshot } from '../engine/duckdb';
import { autoTitle, compileQuestion } from '../spec/compile';
import { notesSent, offerOf, promote, renew, PromoteError, type Chosen, type Dashboard } from '../spec/promote';
import { madeWith } from '../spec/versions';
import { backToMyWork, pulledOf, saveNow } from './autosave';
import { startCopy } from './connection';
import { iMay, useAccount, useWorkspace } from './person';
import { addChat, canDraw, compileContext, isGuest, newId, openAnswers, openProduct, openWorkspace, pack, runChecks, showAnswer, sqlBehind, tileSpec, tiles, useApp, viewsBehind, writtenFor, type Answer, type OpenProduct, type State, type Talk } from './store';
import { asked, stores } from './workspace';
import { answerTrust, dashboardTrust, type Trust } from '../core/trust';
import type { Doc } from '../core/edit';
import type { Brief } from '../core/types';
import type { WorkspaceId } from '../core/workspaces';

export const useProducts = create<{ lines: ProductLine[]; /** Your own drafts that a checker sent back, with the notes. */ sentBack: DraftVersion[]; connections: ListedConnection[]; /** Null until they are known. */ problem: string | null; loaded: boolean }>(() => ({ lines: [], sentBack: [], connections: [], problem: null, loaded: false }));

const here = () => { const { current } = useWorkspace.getState(); if (!current) throw new Error('Open a workspace first.'); return current.id; };
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

const myId = () => useAccount.getState().user?.id;

/** The products and servers this person may see. */
export async function loadProducts() {
  const workspace = here(), { metadata } = stores();
  try {
    const [lines, connections] = await Promise.all([metadata.listProducts(workspace), metadata.listConnections(workspace)]);
    const mine = lines.filter((l) => l.draft?.returned && l.draft.author.userId === myId());
    // One that can't be read now is still in the menu.
    const sentBack = (await Promise.all(mine.map((l) => metadata.getDraft(l.id).catch(() => null)))).filter((d): d is DraftVersion => !!d && isReturned(d));
    useProducts.setState({ lines, sentBack, connections, problem: null, loaded: true });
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

export interface Prepared { metadata: ProductMetadata; leftOut: LeftOut[]; file: Uint8Array; rows: number; origin: Origin; /** The draft it takes the place of, as it was when this was prepared. */ replaces?: DraftVersion }
/** What goes in: what someone chose, or the next version of a product with only its data new. */
export type Wanted = Chosen | { sameAs: string };
let ready: { for: string; doc: unknown; prepared: Prepared } | null = null;
/** The same choice on the same dashboard. */
const keyOf = (c: Wanted, s: State, product?: string) => JSON.stringify([product, 'sameAs' in c ? c.sameAs : [c.title.trim(), [...c.columns].sort(), [...c.parts].sort()], s.profile?.fingerprint, Object.keys(s.answers)]);

const targetOf = (wanted: Wanted) => ('sameAs' in wanted ? wanted.sameAs : undefined);

/** Whether the data that is open is what this draft was made from, or its corrected copy: the same name, or every column. */
export function madeFromThis({ metadata: { datasets: [d] } }: Pick<DraftVersion, 'metadata'>, s: Pick<State, 'profile' | 'fileName'> = useApp.getState()): boolean {
  const own = new Set(s.profile?.columns.map((c) => c.name));
  return !!s.profile && (d.name === s.fileName || d.columns.every((c) => own.has(c.name)));
}

/** The draft of this product that promoting again takes the place of: your own, once a checker sent it back. None when it has no draft. */
async function draftToReplace(product?: string): Promise<DraftVersion | undefined> {
  if (!product || !useProducts.getState().lines.find((l) => l.id === product)?.draft) return undefined;
  const at = await stores().metadata.getDraft(product);
  if (!isReturned(at) || at.author.userId !== myId()) throw new PromoteError('This Data Product has a draft that was not sent back to you. Open the draft to change it.');
  if (useApp.getState().product) throw new PromoteError('Close the Data Product that is open first. Your own dashboard is what is promoted.');
  return at;
}

/** Writes the snapshot and the metadata in this browser, to show exactly what would be uploaded. Nothing is sent. */
export async function prepare(wanted: Wanted, onProgress?: (text: string) => void, productId = targetOf(wanted)): Promise<Prepared> {
  const replaces = await draftToReplace(productId);
  const s = useApp.getState(), from = dashboardNow(), key = keyOf(wanted, s, productId);
  if (ready?.for === key && ready.doc === from.doc && ready.prepared.replaces?.revision === replaces?.revision) return ready.prepared;
  const source = { made: madeWith(from.pack), name: s.fileName };
  const last = 'sameAs' in wanted ? (replaces ?? await stores().metadata.getPublished(wanted.sameAs)).metadata : null;
  if (last && last.made.pack.id !== from.pack.id) throw new PromoteError('This data was read as another kind of data than the last version. Change the data pack in Settings, under Data.');
  const make = (as: typeof source & { columns: { name: string; type: string }[]; pulled?: Pulled }) => (last ? { metadata: renew(last, from, as), leftOut: [] } : promote(from, wanted as Chosen, as));
  // Said before any row is copied, when it can't be.
  make({ ...source, columns: from.profile.columns });
  const names = last ? last.datasets[0].columns.map((c) => c.name) : [...(wanted as Chosen).columns];
  let total: number | undefined;
  const copy = s.liveSql ? await startCopy(`SELECT ${names.map(quoteIdent).join(', ')} FROM (\n${s.liveSql}\n)`, DEFAULT_COPY_ROWS) : undefined;
  const { data, columns, rows } = await writeSnapshot(names, copy && { ...copy, onProgress });
  if (copy && rows >= DEFAULT_COPY_ROWS) total = await copy.countAll().catch(() => undefined);
  const { pulled } = pulledOf(s);
  // Live rows are read again now, and so are what is true now.
  const when = pulled && copy ? { ...pulled, at: new Date().toISOString() } : pulled;
  const made = make({ ...source, columns, ...(when ? { pulled: { ...when, ...(total && total > rows ? { totalRows: total } : {}) } } : {}) });
  const notes = last ? '' : notesSent(from.tiles, (wanted as Chosen).parts);
  // Names only, so that who checks it sees what isn't in it.
  const leftOut = from.profile.columns.filter((c) => !names.includes(c.name)).map((c) => ({ name: c.name, ...(mayIdentify(c) ? { personal: true as const } : {}) }));
  const origin: Origin = { leftOut, ...(notes ? { notes } : {}), ...(s.pulled?.address ? { address: s.pulled.address } : {}), ...(s.pulled?.query ? { query: s.pulled.query } : {}) };
  const prepared = { ...made, file: new Uint8Array(await data.arrayBuffer()), rows, origin, ...(replaces ? { replaces } : {}) };
  if (useApp.getState().history.present !== from.doc) throw new PromoteError('The dashboard changed while its data was copied. Try again.');
  ready = { for: key, doc: from.doc, prepared };
  return prepared;
}

/** Uploads it as a draft: a new product, the next version of `productId`, or in place of its draft when that was sent back. */
export async function promoteNow(wanted: Wanted, productId = targetOf(wanted)) {
  const workspace = here(), { metadata: store, snapshots } = stores();
  // What was shown is what is sent, over the draft as it was then: a change someone saved since is refused, not overwritten.
  const shown = ready?.for === keyOf(wanted, useApp.getState(), productId) && ready.doc === useApp.getState().history.present ? ready.prepared : null;
  const { metadata, file, origin, replaces } = shown ?? await prepare(wanted, undefined, productId);
  const saved = await snapshots.save(workspace, file);
  const content: ProductContent = { metadata, snapshots: [{ datasetId: 'main', ...saved }], origin };
  try {
    const made = replaces ? { ...await store.saveDraft(asked(), replaces, content), version: replaces.version } : await store.createDraft(asked(), workspace, content, productId);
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

async function openIt(title: string, get: () => Promise<OpenProduct>, place?: (p: OpenProduct) => WorkspaceId | undefined) {
  const workspace = here(), before = useApp.getState().product;
  await saveNow(); // What is open now is the person's own work.
  await openProduct(title, async () => {
    const product = await get();
    return { product, go: place?.(product), data: await stores().snapshots.open(product.kind === 'published' ? product.at.workspaceId : workspace, product.at.snapshots[0].sha256) };
  });
  const s = useApp.getState();
  // It could not be opened: the person's own work comes back, and the reason stays.
  if (!s.product && s.phase === 'empty') { const { error } = s; await backToMyWork(); useApp.setState({ error }); }
  const open = useApp.getState();
  if (!open.product || open.product === before) throw new Error(open.error ?? 'It couldn\'t be opened. The conversation says why.');
}
const nameOf = (id: string) => useProducts.getState().lines.find((l) => l.id === id)?.title ?? 'the Data Product';

/** One that was sent back to you opens in Explore, where its charts are changed. Any other is looked over in Build. */
export const openDraft = (id: string, place?: WorkspaceId) => openIt(nameOf(id), async () => { const at = await stores().metadata.getDraft(id); return { kind: 'draft', at, title: titleIn(at.metadata) }; },
  ({ kind, at }) => place ?? (kind === 'draft' && isReturned(at) && !isReworked(at) && at.author.userId === myId() ? 'explore' : 'build'));
export const openPublished = (id: string, version?: number) => openIt(nameOf(id), async () => { const at = await stores().metadata.getPublished(id, version); return { kind: 'published', at, title: titleIn(at.metadata) }; });

/** The data each published version was made from. A version never changes, so it is asked for once. */
const madeFrom = new Map<string, { name: string; columns: string[] }>();
/** The published Data Product made from the person's own data that is open: the same name, with every column it has. The newest, if there are several. */
async function publishedOfMine(): Promise<string | null> {
  const s = useApp.getState();
  if (isGuest(s) || !s.profile) return null;
  if (!useProducts.getState().loaded) await loadProducts();
  const own = new Set(s.profile.columns.map((c) => c.name));
  const ready = useProducts.getState().lines.flatMap(({ id, versions }) => { const v = versions.find((x) => x.state === 'published'); return v ? [{ id, ...v }] : []; });
  const fits = await Promise.all(ready.map(async ({ id, version }) => {
    const key = `${id} ${version}`;
    if (!madeFrom.has(key)) {
      const from = await stores().metadata.getPublished(id, version).then(({ metadata: { datasets: [d] } }) => ({ name: d.name, columns: d.columns.map((c) => c.name) }), () => null);
      if (!from) return false;
      madeFrom.set(key, from);
    }
    const { name, columns } = madeFrom.get(key)!;
    return name === s.fileName && columns.every((c) => own.has(c));
  }));
  return ready.filter((_, i) => fits[i]).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0]?.id ?? null;
}

let looking = false;
/** Brief, from the menu: what was published from the data that is open, when anything was. Otherwise the data as it is. */
export async function openBrief() {
  if (looking) return;
  looking = true;
  try {
    const was = useApp.getState(), id = await publishedOfMine(), s = useApp.getState();
    // They went elsewhere while it was looked up.
    if (s.profile !== was.profile || s.product !== was.product || s.workspace !== was.workspace || s.settings !== was.settings || s.phase !== was.phase) return;
    // One that can't be opened leaves their own data open, and the conversation says why.
    if (!id || !(await openPublished(id).then(() => true, () => false))) openWorkspace('brief');
  } finally { looking = false; }
}
// While the newest version is open the address is its own, so a reload comes back to it. An older one has none.
useApp.subscribe?.((s, was) => {
  if (s.product === was.product || typeof location === 'undefined') return;
  const at = s.product?.kind === 'published' ? s.product.at : null;
  const newer = at && useProducts.getState().lines.find((l) => l.id === at.productId)?.versions.some((v) => v.state === 'published' && v.version > at.version);
  if (at && !newer) history.replaceState(null, '', productLink('', at.productId));
  else if (productIdIn(location.hash)) history.replaceState(null, '', location.pathname + location.search);
});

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
  // Asked by every part of the review on every change of the state.
  if (looked && looked.at === at && looked.doc === s.history.present && looked.reviewed === s.reviewed && saved?.of === at && looked.saved === saved.text) return looked.differs;
  const differs = compared(s, at);
  looked = { at, doc: s.history.present, reviewed: s.reviewed, saved: saved?.text, differs };
  return differs;
}
let looked: { at: unknown; doc: unknown; reviewed: unknown; saved?: string; differs: boolean } | null = null;
function compared(s: Pick<State, 'product' | 'history' | 'reviewed'>, at: unknown): boolean {
  try {
    const text = JSON.stringify(contentNow(s)!.metadata);
    if (saved?.of !== at) saved = { of: at, text };
    return text !== saved!.text;
  } catch (e) { if (e instanceof MetadataError) return true; throw e; }
}

/** The open draft as it is stored now. What is on screen stays. */
function refreshed(at: DraftVersion) {
  if (saved) saved = { of: at, text: saved.text };
  useApp.setState((s) => (s.product?.kind === 'draft' ? { product: { kind: 'draft', at, title: titleIn(at.metadata) } } : {}));
}

export async function saveDraft() {
  const at = draftNow(), { metadata, leftOut } = contentNow()!;
  await stores().metadata.saveDraft(asked(), at, { metadata, snapshots: at.snapshots });
  saved = { of: at, text: JSON.stringify(metadata) };
  refreshed(await stores().metadata.getDraft(at.productId));
  await loadProducts();
  return { leftOut };
}

/** The open draft, when what is on screen is what is stored. */
const savedDraft = () => { const at = draftNow(); if (hasChanges()) throw new Error('Save your changes first.'); return at; };

/** What a chart is called: the title someone gave it, or the one its spec makes. */
export function chartTitle(t: Tile): string {
  try { const spec = tileSpec(t); return spec.title || autoTitle(spec, compileContext()) || 'Untitled chart'; } catch { return t.patch.title || 'Untitled chart'; }
}
/** Whether a query runs on this data and gives any row. */
const runs = (sql: string, what: string) => query(`SELECT count(*) AS n FROM (\n${sql}\n) AS q`, `Review: ${what}`).then(([r]) => Number(r?.n) > 0, () => false);
/** The version readers have now, or none. */
const lastOf = ({ productId, version }: DraftVersion) => (version === 1 ? undefined : stores().metadata.getPublished(productId).catch((e: unknown) => { if (e instanceof StoreError && e.problem === 'missing') return undefined; throw e; }));

let reviewed: { of: DraftVersion; made: Submission } | null = null;
/** The Review Artifact of the open draft and its SQL, worked out in this browser on the draft's own data. Nothing is sent. */
export async function reviewNow(): Promise<Submission> {
  const at = savedDraft();
  if (reviewed?.of === at) return reviewed.made;
  if (!useApp.getState().checks.length || useApp.getState().checks.some((c) => c.status === 'unchecked')) await runChecks();
  const s = useApp.getState(), { profile, views, checks } = s, ctx = compileContext(pack().viewName), last = await lastOf(at), { brief } = s.history.present;
  const charts = tiles().filter((t) => !isBlock(t)).map((t) => ({ kind: 'chart' as const, id: t.id, title: chartTitle(t), sql: sqlBehind(t), drawn: canDraw(t) }));
  const questions = at.metadata.questions.map((q) => { const c = compileQuestion(q.chart, ctx, pack().viewName); return { kind: 'question' as const, id: q.id, title: q.question, sql: c.ok ? c.sql : null, drawn: c.ok }; });
  const parts = await Promise.all([...charts, ...questions].map(async ({ drawn, ...p }) => ({ ...p, works: drawn && (!p.sql || await runs(p.sql, p.title)) })));
  const { header } = s.history.present.layout, rows = writtenFor(views?.shown);
  const made = makeReview({
    metadata: at.metadata, sha256: at.snapshots[0].sha256, rows: profile!.rows, nullPct: Object.fromEntries(profile!.columns.map((c) => [c.name, c.nullPct])), leftOut: at.origin?.leftOut, parts, views: viewsBehind(), checks,
    assumed: brief.order.map((id) => brief.fields[id]).filter((f) => isAssumed(f, isChecked(s.product, f.id))).map((f) => f.label),
    otherRows: new Set([...(needsLine(header?.takeaway, rows) ? ['header'] : []), ...tiles().filter((t) => needsLine(t.takeaway, rows)).map((t) => t.id)]),
    readAgain: new Set(at.reviews.filter((r) => r.kind === 'text').map((r) => r.item)),
    ...(last ? { last: { version: last.version, metadata: last.metadata, sha256: last.snapshots[0].sha256 } } : {}),
    titleOf: (t) => chartTitle(t as Tile), labelOf: (id) => brief.fields[id]?.label ?? id,
  });
  if (draftNow() !== at || hasChanges()) throw new Error('The draft changed while its review was made. Try again.');
  reviewed = { of: at, made };
  return made;
}

/** Puts the open draft before a checker, with its review. */
export async function submitDraft(releaseNote?: string) {
  const made = await reviewNow(), at = savedDraft();
  await stores().metadata.submitForReview(asked(), at, { ...made, ...(releaseNote?.trim() ? { releaseNote } : {}) });
  refreshed(await stores().metadata.getDraft(at.productId));
  await loadProducts();
}

/** Sends the open draft back to who submitted it, saying what to change. */
export async function requestChanges(note: string) {
  const at = savedDraft();
  await stores().metadata.requestChanges(asked(), at, note);
  refreshed(await stores().metadata.getDraft(at.productId));
  await loadProducts();
}

/** A draft and its data. One that is open closes. */
export async function deleteDraft(id: string) {
  const { product } = useApp.getState(), open = product?.kind === 'draft' && product.at.productId === id ? product.at : null;
  await stores().metadata.deleteDraft(asked(), open ?? await stores().metadata.getDraft(id));
  await loadProducts();
  if (open) await backToMyWork();
}

export const closeProduct = () => backToMyWork();

// ---------- What stays published. For Owners ----------

/** Readers get the version before. One that is open stays on screen until it is closed, here as for them. */
export async function withdraw(product: string, version: number) { await stores().metadata.withdraw(asked(), product, version); await loadProducts(); }
export async function purge(product: string, version: number) { const r = await stores().metadata.purge(asked(), product, version); await loadProducts(); return r; }
/** Its name confirms that it becomes public. Later versions then are as they are published. */
export async function setPublic(product: string, isPublic: boolean, name = '') {
  if (isPublic && name.trim() !== useProducts.getState().lines.find((l) => l.id === product)?.title.trim()) throw new Error("That isn't the Data Product's name.");
  await stores().metadata.setPublic(asked(), product, isPublic); await loadProducts();
}

// ---------- Checking a draft, and publishing it ----------

export async function check(item: ReviewItem, ok: boolean) {
  const at = savedDraft();
  await stores().metadata.recordReview(asked(), at, item, ok);
  refreshed(await stores().metadata.getDraft(at.productId));
}

/** Keeps an answer's question in the draft, for readers to ask without a model. */
export function keepQuestion(answerId: string) {
  draftNow();
  const a = useApp.getState().answers[answerId];
  if (!a?.spec) throw new Error("This answer was written as SQL, so it can't be kept: ask it another way.");
  if (useApp.getState().reviewed.some((q) => q.id === a.id)) return;
  useApp.setState((s) => ({ reviewed: [...s.reviewed, { id: a.id, datasetId: 'main', ...a.spec! }] }));
}
export const dropQuestion = (id: string) => { draftNow(); useApp.setState((s) => ({ reviewed: s.reviewed.filter((q) => q.id !== id) })); };

/** Makes the draft what readers see, under the name of the person doing it, and opens it as they will. */
export async function publishDraft() {
  const at = savedDraft();
  const { version } = await stores().metadata.publish(asked(), at);
  await loadProducts();
  await openPublished(at.productId, version);
  return { version };
}

// ---------- Reading a version ----------

const definitionsOf = (b: Brief) => JSON.stringify([b.order.map((id) => [id, b.fields[id].value]), b.groupings ?? []]);
/** What a reader can't change and still see what was published. Filters and zooms only narrow it, and say so themselves. */
const dashboardOf = ({ layout: { filters: _f, rail: _r, controls: _c, presets: _p, ...rest } }: Doc) =>
  JSON.stringify({ ...rest, tiles: rest.tiles.map((t) => ({ ...t, patch: { ...t.patch, drill: undefined } })) });
let published: { of: unknown; definitions: string; dashboard: string } | null = null;
useApp.subscribe?.((s, was) => {
  if (s.product !== was.product) published = s.product?.kind === 'published' ? { of: s.product.at, definitions: definitionsOf(s.history.present.brief), dashboard: dashboardOf(s.history.present) } : null;
});
const versionIn = (s: Pick<State, 'product'>) => (s.product?.kind === 'published' && published?.of === s.product.at ? s.product.at : null);

let judged: { at: unknown; doc: Doc; trust: Trust } | null = null;
/** How far to trust the dashboard on screen. */
export function trustNow(s: Pick<State, 'product' | 'history'> = useApp.getState()): Trust {
  const at = versionIn(s), doc = s.history.present;
  if (judged?.at === at && judged.doc === doc) return judged.trust;
  const trust = dashboardTrust(at, !!at && published!.definitions === definitionsOf(doc.brief) && published!.dashboard === dashboardOf(doc));
  judged = { at, doc, trust };
  return trust;
}
export const trustOf = (a: Answer, s: Pick<State, 'product'> = useApp.getState()): Trust => {
  const at = versionIn(s);
  return answerTrust(at, { keptAs: a.keptAs, spec: !!a.spec && !a.forecast, definitions: !!at && !!a.brief && definitionsOf(a.brief) === published!.definitions });
};
/** A definition an Engineer checked, in the version or draft that is open. */
export const isChecked = (product: OpenProduct | null, field: string) => !!product?.at.reviews.some((r) => r.kind === 'definition' && r.item === field);

const plain = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The kept question someone typed word for word. */
export const keptQuestion = (text: string) => useApp.getState().reviewed.find((q) => plain(q.question) === plain(text));
export async function showKept(id: string, talk?: Talk) {
  const q = useApp.getState().reviewed.find((x) => x.id === id);
  if (!q) throw new Error("This question isn't in what is open.");
  await showAnswer(q.question, q.title, q.explanation, { spec: q.chart }, { keptAs: id, talk });
}
export async function askKept(id: string) {
  const q = useApp.getState().reviewed.find((x) => x.id === id);
  // The answers are beside the dashboard in Brief.
  addChat({ kind: 'user', id: newId(), text: q?.question ?? '' }, 'brief');
  openAnswers(true);
  await showKept(id, 'brief');
}

let previewed: { doc: unknown; chat: unknown } | null = null;
/** Look at the stored draft as a Viewer will once it is published. What is tried there is gone when it ends. */
export async function preview(on: boolean) {
  if (on) {
    savedDraft();
    previewed = { doc: useApp.getState().history.present, chat: useApp.getState().chat };
    useWorkspace.setState({ asViewer: true });
    openWorkspace('brief');
    return;
  }
  const s = useApp.getState(), same = previewed?.doc === s.history.present && previewed.chat === s.chat;
  useWorkspace.setState({ asViewer: false });
  if (s.product?.kind === 'draft' && !same) await openDraft(s.product.at.productId, 'build');
  else openWorkspace('build');
}
// Whatever else is opened is seen in the person's own role.
useApp.subscribe?.((s, was) => { if (s.product !== was.product && useWorkspace.getState().asViewer) useWorkspace.setState({ asViewer: false }); });

/** A draft of the next version, from the published one that is open: the same data, to change the rest. */
export async function nextVersion() {
  const { product } = useApp.getState();
  if (product?.kind !== 'published') throw new Error('Open a published version first.');
  const { productId, metadata, snapshots, origin } = product.at;
  await stores().metadata.createDraft(asked(), here(), { metadata, snapshots, ...(origin ? { origin } : {}) }, productId);
  await loadProducts();
  await openDraft(productId);
}

// ---------- Servers listed for everyone ----------

export async function addConnection(name: string, url: string) { await stores().metadata.addConnection(asked(), here(), { name, url }); await loadProducts(); }
export async function removeConnection(id: string) { await stores().metadata.removeConnection(asked(), here(), id); await loadProducts(); }
