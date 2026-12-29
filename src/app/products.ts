// Data Products in the Workspace that is open: making a draft from the dashboard, opening one, saving, submitting,
// sending back, promoting again, publishing and deleting it. Data leaves this browser only in `promoteNow`, and only the columns someone ticked.
import { create } from 'zustand';
import { DEFAULT_COPY_ROWS } from '../core/clickhouse';
import { MetadataError, toMetadata, type LeftOut, type MetaDataset, type Origin, type ProductMetadata, type Pulled } from '../core/metadata';
import { quoteIdent, SILVER_VIEW } from '../core/pack';
import { productIdIn, productLink, sharedColumns } from '../core/share';
import { isAssumed } from '../core/brief';
import { isBlock, type Tile } from '../core/layout';
import { mayIdentify, recordedLeftOut } from '../core/personal';
import { trimmedOut } from '../core/pipeline';
import { makeReview, type Submission } from '../core/reviewArtifact';
import { isReturned, isReworked, StoreError, type DraftAt, type DraftVersion, type ListedConnection, type ProductContent, type ProductLine, type PublishedVersion, type ReviewItem } from '../core/stores';
import { needsLine } from '../core/takeaway';
import { cleanedRows, isLive, missingIn, query, writeSnapshot } from '../engine/duckdb';
import { definitionState, findFlags, flagKey, flagsOf, MAX_FLAGS, missingUp, sameFinding, stillConfirmed, type DefinitionState, type Steps } from '../core/flags';
import { autoTitle, compileQuestion } from '../spec/compile';
import { notesSent, offerOf, promote, renew, PromoteError, type Chosen, type Dashboard } from '../spec/promote';
import { madeWith } from '../spec/versions';
import { backToMyWork, pulledOf, saveNow } from './autosave';
import { startCopy } from './connection';
import { brokenBy, contractOf } from './contracts';
import { iMay, useAccount, useWorkspace } from './person';
import { dropKept, findKept, forgetDraft, keepDraft } from './draftAutosave';
import { leftOutNow } from './repair';
import { describeDraft, factsNow, useSources } from './sources';
import { addChat, canDraw, compileContext, isGuest, newId, note, openAnswers, openProduct, openWorkspace, pack, runChecks, showAnswer, sqlBehind, tileSpec, tiles, useApp, viewsBehind, writtenFor, type Answer, type OpenProduct, type State, type Talk } from './store';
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
export async function draftToReplace(product?: string): Promise<DraftVersion | undefined> {
  if (!product || !useProducts.getState().lines.find((l) => l.id === product)?.draft) return undefined;
  const at = await stores().metadata.getDraft(product);
  if (!isReturned(at) || at.author.userId !== myId()) throw new PromoteError('This Data Product has a draft that was not sent back to you. Open the draft to change it.');
  if (useApp.getState().product) throw new PromoteError('Close the Data Product that is open first. Your own dashboard is what is promoted.');
  return at;
}

/** Whether the cleaning query says the same on the columns that go in as on the whole file. It runs again for every reader. */
export async function silverFits(silver: string | undefined, names: string[], own: boolean) {
  if (!silver) return;
  if (isLive()) throw new PromoteError("The last version has a cleaning query, which can't run on a Live dataset. Copy the rows into DataPier first.");
  const rows = await cleanedRows(silver, names).catch((e: unknown) => { throw new PromoteError(`The cleaning query can't run on ${own ? 'the columns you chose' : 'this data'}. ${said(e)}`); });
  if (!rows) throw new PromoteError('The cleaning query leaves no rows of this data.');
  if (!own) return;
  const [r] = await query(`SELECT count(*) AS n FROM ${SILVER_VIEW}`, 'Rows after cleaning');
  if (Number(r?.n) !== rows) throw new PromoteError('The cleaning query gives other rows without the columns you left out. Choose the columns it reads too, or change the query.');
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
  await silverFits(last ? last.silver : from.doc.brief.silver, names, !last);
  let total: number | undefined;
  const copy = s.liveSql ? await startCopy(`SELECT ${names.map(quoteIdent).join(', ')} FROM (\n${s.liveSql}\n)`, DEFAULT_COPY_ROWS) : undefined;
  const { data, columns, rows } = await writeSnapshot(names, copy && { ...copy, onProgress });
  if (copy && rows >= DEFAULT_COPY_ROWS) total = await copy.countAll().catch(() => undefined);
  const { pulled } = pulledOf(s);
  // Live rows are read again now, and so are what is true now.
  const when = pulled && copy ? { ...pulled, at: new Date().toISOString() } : pulled;
  const given = make({ ...source, columns, ...(when ? { pulled: { ...when, ...(total && total > rows ? { totalRows: total } : {}) } } : {}) });
  // What was agreed to in the version readers have now, and says the same, isn't asked about again.
  const before = productId ? await publishedNow(productId) : undefined, made = before ? { ...given, metadata: { ...given.metadata, brief: stillConfirmed(given.metadata.brief, agreedIn(before)) } } : given;
  const notes = last ? '' : notesSent(from.tiles, (wanted as Chosen).parts);
  // Names only, so that who checks it sees what isn't in it.
  const leftOut = recordedLeftOut(from.profile.columns, names, s.combined ? trimmedOut(s.combined.pipeline) : []);
  const origin: Origin = { leftOut, ...(notes ? { notes } : {}), ...(s.pulled?.address ? { address: s.pulled.address } : {}), ...(s.pulled?.query ? { query: s.pulled.query } : {}) };
  const prepared = { ...made, file: new Uint8Array(await data.arrayBuffer()), rows, origin, ...(replaces ? { replaces } : {}) };
  if (useApp.getState().history.present !== from.doc) throw new PromoteError('The dashboard changed while its data was copied. Try again.');
  ready = { for: key, doc: from.doc, prepared };
  return prepared;
}

/** Uploads it as a draft: a new product, the next version of `productId`, or in place of its draft when that was sent back. */
export async function promoteNow(wanted: Wanted, productId = targetOf(wanted)) {
  const workspace = here();
  // What was shown is what is sent, over the draft as it was then: a change someone saved since is refused, not overwritten.
  const shown = ready?.for === keyOf(wanted, useApp.getState(), productId) && ready.doc === useApp.getState().history.present ? ready.prepared : null;
  const sent = shown ?? await prepare(wanted, undefined, productId), facts = factsNow(sent.metadata.datasets[0].columns.map((c) => c.name));
  const made = await upload(workspace, sent, productId), untold = await describeDraft(made, facts);
  if (untold) note(untold);
  return made;
}

/** Sends a prepared file and its metadata as a draft. */
export async function upload(workspace: string, { metadata, file, origin, replaces }: Pick<Prepared, 'metadata' | 'file' | 'origin' | 'replaces'>, productId?: string) {
  const { metadata: store, snapshots } = stores();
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
  await keepDraft(); // Or their changes to another draft.
  await openProduct(title, async () => {
    const product = await get();
    return { product, go: place?.(product), data: await stores().snapshots.open(product.kind === 'published' ? product.at.workspaceId : workspace, product.at.snapshots[0].sha256) };
  });
  const s = useApp.getState();
  // It could not be opened: the person's own work comes back, and the reason stays.
  if (!s.product && s.phase === 'empty') { const { error } = s; await backToMyWork(); useApp.setState({ error }); }
  const open = useApp.getState();
  if (!open.product || open.product === before) throw new Error(open.error ?? 'It couldn\'t be opened. The conversation says why.');
  hasChanges(); // What it is compared with: the draft as it is stored, before what was kept of it comes back.
  await findKept();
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

/** The data on screen, once it was put right: its columns as they are now, with the marks of the ones that may say who someone is. */
function newRows(was: MetaDataset): MetaDataset {
  const { profile, combined, pulled } = useApp.getState(), marked = new Set(combined?.pipeline.gold.columns.filter((c) => c.personal).map((c) => c.name));
  return { ...was, columns: sharedColumns(profile!.columns).map((c, i) => ({ ...c, ...(marked.has(c.name) || mayIdentify(profile!.columns[i]) ? { personal: true as const } : {}) })), ...(pulled ? pulledOf({ pulled }) : {}) };
}
type OnScreen = Pick<State, 'product' | 'history' | 'reviewed'> & Partial<Pick<State, 'repair'>>;
/** The draft as it is on screen. The data and its columns stay the ones it was made with, unless they were put right in it. */
export function contentNow(s: OnScreen = useApp.getState()): { metadata: ProductMetadata; leftOut: LeftOut[] } | null {
  if (s.product?.kind !== 'draft') return null;
  const { metadata: m } = s.product.at;
  return toMetadata({ made: m.made, dataset: s.repair?.landed ? newRows(m.datasets[0]) : m.datasets[0], doc: s.history.present, tiles: tiles(), questions: s.reviewed });
}
/** What saving the open draft unchanged would write: opening it fills in what an older draft leaves out. */
let saved: { of: unknown; text: string } | null = null;
/** Whether the draft on screen differs from the one saved. Asked first as it opens. */
export function hasChanges(s: OnScreen = useApp.getState()): boolean {
  if (s.product?.kind !== 'draft') return false;
  if (s.repair?.landed) return true;
  const { at } = s.product;
  // Asked by every part of the review on every change of the state.
  if (looked && looked.at === at && looked.doc === s.history.present && looked.reviewed === s.reviewed && saved?.of === at && looked.saved === saved.text) return looked.differs;
  const differs = compared(s, at);
  looked = { at, doc: s.history.present, reviewed: s.reviewed, saved: saved?.text, differs };
  return differs;
}
let looked: { at: unknown; doc: unknown; reviewed: unknown; saved?: string; differs: boolean } | null = null;
function compared(s: OnScreen, at: unknown): boolean {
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
  if (useApp.getState().repair?.landed) return saveRows();
  const at = draftNow(), { metadata, leftOut } = contentNow()!;
  await stores().metadata.saveDraft(asked(), at, { metadata, snapshots: at.snapshots });
  saved = { of: at, text: JSON.stringify(metadata) };
  refreshed(await stores().metadata.getDraft(at.productId));
  await loadProducts();
  return { leftOut };
}

/** The same with other rows: they are uploaded as a new file, and what an engineer checked of what changed has to be checked again. */
async function saveRows() {
  const workspace = here(), at = draftNow(), s = useApp.getState(), { metadata, leftOut } = contentNow(s)!, doc = s.history.present, { metadata: store, snapshots } = stores();
  if (useSources.getState().busy) throw new Error('Wait until the last change is done.');
  const { data } = await writeSnapshot(metadata.datasets[0].columns.map((c) => c.name)), saved_ = await snapshots.save(workspace, new Uint8Array(await data.arrayBuffer()));
  const facts = factsNow(metadata.datasets[0].columns.map((c) => c.name));
  let made: DraftAt;
  try {
    made = await store.saveDraft(asked(), at, { metadata, snapshots: [{ datasetId: 'main', ...saved_ }], origin: { ...at.origin, leftOut: leftOutNow(s) } });
  } catch (e) {
    // The same bytes may be another version's, and then they stay.
    if (saved_.sha256 !== at.snapshots[0].sha256) await snapshots.delete(workspace, saved_.sha256).catch(() => {});
    throw e;
  }
  const untold = await describeDraft(made, facts), now = await store.getDraft(at.productId);
  useApp.setState((x) => ({ repair: x.repair && { ...x.repair, landed: x.combined !== s.combined } }));
  refreshed(now);
  // What it is compared with from now on, unless something was changed while it was saved.
  saved = null;
  if (useApp.getState().history.present === doc && useApp.getState().reviewed === s.reviewed) hasChanges(); else saved = { of: now, text: JSON.stringify(metadata) };
  if (untold) note(untold);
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
const publishedNow = (productId: string) => stores().metadata.getPublished(productId).catch((e: unknown) => { if (e instanceof StoreError && e.problem === 'missing') return undefined; throw e; });
export const agreedIn = (v: PublishedVersion) => ({ brief: v.metadata.brief, reviews: v.reviews });

/** The version before the open draft, to compare its definitions with. It is read once for each draft that is opened. */
export const useLast = create<{ of: string | null; last: PublishedVersion | null | undefined }>(() => ({ of: null, last: undefined }));
async function lastOf({ productId, version }: DraftVersion): Promise<PublishedVersion | undefined> {
  const last = version === 1 ? undefined : await publishedNow(productId);
  useLast.setState({ of: productId, last: last ?? null });
  return last;
}
useApp.subscribe?.((s, was) => {
  if (s.product === was.product) return;
  const at = s.product?.kind === 'draft' ? s.product.at : null;
  if (!at) useLast.setState({ of: null, last: undefined });
  else if (useLast.getState().of !== at.productId) { useLast.setState({ of: at.productId, last: undefined }); void lastOf(at).catch(() => {}); }
});
/** How a definition on screen compares with the version readers have now. Null when there is none, or it isn't known yet. */
export const stateOf = (f: { id: string; value: string | null }, last: PublishedVersion | null | undefined): DefinitionState | null => (last ? definitionState(f, agreedIn(last)) : null);

/** The rows at each step on this data, and the definitions that leave some out. */
export async function countSteps(last: PublishedVersion | null | undefined = useLast.getState().last): Promise<Steps> {
  const { product, history: { present: { brief } } } = useApp.getState(), p = pack(), count = async (view: string) => Number((await query(`SELECT count(*) AS n FROM ${quoteIdent(view)}`, 'Rows kept at each step'))[0]?.n);
  const [silver, kept] = await Promise.all([brief.silver ? count(SILVER_VIEW) : undefined, count(p.viewName)]);
  const filters = p.viewFilters.map((id) => brief.fields[id]).filter((f) => f && f.value !== null).map((f) => ({ id: f.id, label: f.label, confirmed: f.status === 'confirmed' || isChecked(product, f.id) || stateOf(f, last) === 'unchanged' }));
  return { raw: useApp.getState().profile!.rows, ...(silver === undefined ? {} : { silver }), brief: kept, filters };
}

/** The columns with many more missing values than the version readers have. A version whose data is gone can't be compared. */
async function moreMissing(now: Record<string, number>, sha256: string, last: PublishedVersion | undefined): Promise<string[]> {
  if (!last || last.snapshots[0].sha256 === sha256) return [];
  const data = await stores().snapshots.open(last.workspaceId, last.snapshots[0].sha256).catch((e: unknown) => { if (e instanceof StoreError && e.problem === 'missing') return null; throw e; });
  return data ? missingUp(await missingIn(new Blob([data as Uint8Array<ArrayBuffer>]), last.metadata.datasets[0].columns), now) : [];
}

let reviewed: { of: DraftVersion; contract: number; made: Submission } | null = null;
/** The Review Artifact of the open draft and its SQL, worked out in this browser on the draft's own data. Nothing is sent. */
export async function reviewNow(): Promise<Submission> {
  const at = savedDraft();
  const held = await contractOf(at.productId);
  if (reviewed?.of === at && reviewed.contract === (held?.revision ?? 0)) return reviewed.made;
  if (!useApp.getState().checks.length || useApp.getState().checks.some((c) => c.status === 'unchecked')) await runChecks();
  const s = useApp.getState(), { profile, views, checks } = s, ctx = compileContext(pack().viewName), last = await lastOf(at), { brief } = s.history.present;
  const charts = tiles().filter((t) => !isBlock(t)).map((t) => ({ kind: 'chart' as const, id: t.id, title: chartTitle(t), sql: sqlBehind(t), drawn: canDraw(t) }));
  const questions = at.metadata.questions.map((q) => { const c = compileQuestion(q.chart, ctx, pack().viewName); return { kind: 'question' as const, id: q.id, title: q.question, sql: c.ok ? c.sql : null, drawn: c.ok }; });
  // What an engineer answered readers with is worked out again too, so that a version never leaves one wrong.
  const answered = (await stores().metadata.listFlags(at.productId)).flatMap((f) => { if (!f.reply?.question) return []; const c = compileQuestion(f.reply.question.chart, ctx, pack().viewName); return [{ id: f.id, question: f.title, sql: c.ok ? c.sql : null }]; });
  const parts = await Promise.all([...charts, ...questions].map(async ({ drawn, ...p }) => ({ ...p, works: drawn && (!p.sql || await runs(p.sql, p.title)) })));
  const failed = [
    ...parts.filter((p) => p.kind === 'question' && !p.works).map((p) => ({ id: p.id, question: p.title })),
    ...(await Promise.all(answered.map(async (q) => (q.sql && await runs(q.sql, q.question) ? null : { id: q.id, question: q.question })))).filter((q) => q !== null),
  ];
  const nullPct = Object.fromEntries(profile!.columns.map((c) => [c.name, c.nullPct])), sha256 = at.snapshots[0].sha256;
  const steps = await countSteps(last ?? null), flags = [...(held ? await brokenBy(held.contract) : []), ...findFlags({ ...steps, missingUp: await moreMissing(nullPct, sha256, last), last: last?.version, failed })].slice(0, MAX_FLAGS);
  const { header } = s.history.present.layout, rows = writtenFor(views?.shown);
  const made = makeReview({
    metadata: at.metadata, sha256, rows: profile!.rows, steps, nullPct, leftOut: at.origin?.leftOut, parts, views: viewsBehind(), checks,
    assumed: brief.order.map((id) => brief.fields[id]).filter((f) => isAssumed(f, isChecked(s.product, f.id) || stateOf(f, last) === 'unchanged')).map((f) => f.label),
    otherRows: new Set([...(needsLine(header?.takeaway, rows) ? ['header'] : []), ...tiles().filter((t) => needsLine(t.takeaway, rows)).map((t) => t.id)]),
    readAgain: new Set(at.reviews.filter((r) => r.kind === 'text').map((r) => r.item)),
    ...(last ? { last: { version: last.version, metadata: last.metadata, sha256: last.snapshots[0].sha256 } } : {}),
    titleOf: (t) => chartTitle(t as Tile), labelOf: (id) => brief.fields[id]?.label ?? id,
  });
  if (draftNow() !== at || hasChanges()) throw new Error('The draft changed while its review was made. Try again.');
  const sent = { ...made, flags };
  reviewed = { of: at, contract: held?.revision ?? 0, made: sent };
  return sent;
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
  if (open) await forgetDraft(open);
  await loadProducts();
  if (open) await backToMyWork();
}

/** `discard`: what was changed in a draft is let go of. Otherwise it waits in this browser. */
export async function closeProduct(discard = false) {
  const { product } = useApp.getState();
  if (product?.kind === 'draft') await (discard ? forgetDraft(product.at) : keepDraft());
  await backToMyWork();
}
/** The draft as it is stored, without what was changed here. */
export const discardChanges = async () => { const at = draftNow(); await dropKept(() => openDraft(at.productId, useApp.getState().workspace)); };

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
export async function publishDraft(expiresOn?: string) {
  const at = savedDraft(), { metadata } = stores();
  // Whoever submitted it worked the checks out. They run again here, so that nothing they find goes unsaid.
  const { flags } = await reviewNow(), known = flagsOf(await metadata.listFlags(at.productId), at.version).filter((f) => f.source === 'check');
  const unsaid = flags.filter((f) => !known.some((k) => sameFinding(k, f) || (flagKey(k) === flagKey(f) && k.status !== 'resolved' && k.severity === 'error')));
  for (const f of unsaid) await metadata.raiseFlag(asked(), at, { ...f, source: 'check' });
  if (unsaid.some((f) => f.severity === 'error')) { refreshed(await metadata.getDraft(at.productId)); throw new Error('The checks found something here that its submission didn\'t say. It is under Flags now.'); }
  const { version } = await metadata.publish(asked(), at, expiresOn);
  await loadProducts();
  await openPublished(at.productId, version);
  return { version };
}

// ---------- Reading a version ----------

const definitionsOf = (b: Brief) => JSON.stringify([b.order.map((id) => [id, b.fields[id].value]), b.groupings ?? [], b.silver ?? null, b.measures ?? null]);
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
  const kept = { ...metadata, brief: stillConfirmed(metadata.brief, agreedIn(product.at)) };
  await stores().metadata.createDraft(asked(), here(), { metadata: kept, snapshots, ...(origin ? { origin } : {}) }, productId);
  await loadProducts();
  await openDraft(productId);
}

// ---------- Servers listed for everyone ----------

export async function addConnection(name: string, url: string) { await stores().metadata.addConnection(asked(), here(), { name, url }); await loadProducts(); }
export async function removeConnection(id: string) { await stores().metadata.removeConnection(asked(), here(), id); await loadProducts(); }
