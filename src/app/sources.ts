// Several sources open at once, beside the one the dashboard reads: adding a file or a dataset of the workspace, cleaning
// each, and making one table of them. The dashboard changes only when they are combined or taken apart, and stays as it
// was when that can't be done. Rows stay in this browser, except in `registerSource`, which uploads one when a person says so.
import { create } from 'zustand';
import { follow, keepUp, type Recipe } from '../core/combine';
import { DEFAULT_ROW_CAP } from '../core/hfDataset';
import { resolveLink } from '../core/dataLink';
import type { Pulled } from '../core/metadata';
import { personalIn } from '../core/personal';
import { goldName, isPostJoin, MAX_SOURCES, MAX_STEPS, PipelineError, pipelineOf, sourceId, sourceTable, withColumns, withEvery, withoutColumns, type BuildReport, type CleanStep, type GoldStep, type NewPostJoinStep, type NewStep, type OpenSource, type Pipeline, type PostJoinStep } from '../core/pipeline';
import { lineageOf, type Dataset, type GoldFacts } from '../core/registry';
import type { DraftAt } from '../core/stores';
import { buildPipeline, dropPipeline, dropSources, exportData, holdSource, isLive, landPipeline, landSource, loadFile, loadParquetLinks, loadShared, profile as runProfile, withSilver } from '../engine/duckdb';
import { download } from './download';
import { useWorkspace } from './person';
import { needsStay } from './repair';
import { filteredBy, isGuest, loadDataset, loadMade, note, partsBehind, plainAddress, useApp, type DatasetChoice, type Repair } from './store';
import { asked, stores } from './workspace';

export const useSources = create<{
  /** What is being done, in words. '' when nothing is. */
  busy: string;
  error: string;
  /** How far combining got when it was refused: what was counted up to that step. */
  stopped: BuildReport | null;
  /** What the last change took with it, in words: a filter whose column is gone. */
  told: string;
  /** What the steps of each source did, by its id. */
  counts: Record<string, BuildReport>;
  /** The drawer is open beside the page. */
  open: boolean;
  /** How the person wants them combined, while they choose. Null until something is chosen: then it starts from how they are, or fit. */
  recipe: Recipe | null;
  /** A Hugging Face dataset with several parts, waiting for the person to pick the one to add. */
  choice: DatasetChoice | null;
  /** The registry, of which workspace. */
  of: string | null;
  list: Dataset[];
  problem: string;
}>(() => ({ busy: '', error: '', stopped: null, told: '', counts: {}, open: false, recipe: null, choice: null, of: null, list: [], problem: '' }));

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const here = () => { const { current } = useWorkspace.getState(); if (!current) throw new Error('Open a workspace first.'); return current.id; };
const get = useApp.getState;
/** What is open, as sources. Data that is open alone is one too, though nothing is kept twice for it until something is done with it as a source. */
export function sourcesNow({ sources, profile, fileName, pulled } = get()): OpenSource[] {
  if (sources.length || !profile || profile.live) return sources;
  const personal = personalIn(profile.columns), { address, query, from = 'file', at = '' } = pulled ?? {};
  return [{
    id: sourceId(fileName, []), name: fileName, rows: profile.rows, steps: [], columns: profile.columns.map(({ name, type }) => ({ name, type, ...(personal.has(name) ? { personal: true as const } : {}) })),
    pulled: { from, at, ...(profile.totalRows ? { totalRows: profile.totalRows } : {}) }, ...(address || query ? { origin: { ...(address ? { address } : {}), ...(query ? { query } : {}) } } : {}),
  }];
}
const find = (id: string) => { const x = get().sources.find((s) => s.id === id); if (!x) throw new Error("This source isn't open any more."); return x; };

/** One thing at a time: each reads or replaces the tables of the others. The reason it failed stays on screen beside the sources. */
async function working<T>(busy: string, work: () => Promise<T>): Promise<T> {
  if (useSources.getState().busy) throw new Error('Wait until the last change is done.');
  useSources.setState({ busy, error: '', stopped: null, told: '' });
  try { return await work(); } catch (e) {
    useSources.setState({ error: said(e), stopped: e instanceof PipelineError ? e.report ?? null : null });
    throw e;
  } finally { useSources.setState({ busy: '' }); }
}
/** Why nothing can be put beside what is open, or null. */
export function whyAlone(s = get()): string | null {
  if (s.profile?.live) return 'The rows of this dataset stay in ClickHouse. Copy them into DataPier to combine them with others.';
  if (s.repair) return null;
  if (isGuest(s)) return s.product ? 'This is the data of a Data Product. Close it to combine sources of your own.' : 'This was shared with you. Open data of your own to combine sources.';
  return null;
}

// ---------- What is open ----------

type Told = { pulled: Pulled; origin?: OpenSource['origin']; datasetId?: string; /** Columns someone marked before. */ marked?: readonly { name: string; personal?: true }[] };
/** A table that is a source now, with its columns as they are kept and the marks on those that may say who someone is. */
async function described(id: string, name: string, from: string | undefined, quarters: string[], told: Told): Promise<OpenSource> {
  const columns = await holdSource(id, from), seen = await runProfile(name, quarters, sourceTable(id)), personal = personalIn(seen.columns, told.marked);
  if (!seen.rows) throw new Error('It has no rows.');
  const { totalRows, ...pulled } = told.pulled;
  return {
    id, name, rows: seen.rows, steps: [], columns: columns.map((c) => ({ ...c, ...(personal.has(c.name) ? { personal: true as const } : {}) })),
    pulled: { ...pulled, ...(totalRows && totalRows > seen.rows ? { totalRows } : {}) }, ...(told.origin ? { origin: told.origin } : {}), ...(told.datasetId ? { datasetId: told.datasetId } : {}),
  };
}
/** The sources, with the data the dashboard reads as the first when it is the only one. */
async function withFirst(): Promise<OpenSource[]> {
  const { sources } = get(), [first] = sourcesNow();
  if (sources.length || !first) return sources;
  return [await described(first.id, first.name, undefined, [], { pulled: { ...first.pulled, at: first.pulled.at || new Date().toISOString() }, origin: first.origin, marked: first.columns })];
}
/** Before something is done with a source: the data that is open alone becomes one, with a table of its own. */
async function hold() {
  const why = whyAlone();
  if (why) throw new Error(why);
  if (get().sources.length) return;
  const before = get().profile, sources = await withFirst();
  if (get().profile !== before) throw new Error('Other data was opened meanwhile. Try again.');
  useApp.setState({ sources, combined: null });
}

/** Puts a source beside the ones that are open. `read` loads it into a table of its own. */
async function add(name: string, told: Told, read: (table: string) => Promise<string[]>): Promise<string> {
  const why = whyAlone();
  if (why) throw new Error(why);
  if (get().sources.length >= MAX_SOURCES) throw new Error(`At most ${MAX_SOURCES} sources are open at once. Close one first.`);
  const before = get().profile, sources = await withFirst(), id = sourceId(name, sources.map((x) => x.id));
  try {
    const quarters = await read(sourceTable(id)), next = await described(id, name, sourceTable(id), quarters, told);
    // Other data was opened while this one was read.
    if (get().profile !== before || isLive()) throw new Error('Other data was opened meanwhile. Add it again.');
    // Without the files it was made of (they were too large to keep), what was combined is a source like any other.
    useApp.setState({ sources: [...sources, next], ...(get().sources.length ? {} : { combined: null }) });
    return id;
  } catch (e) {
    await dropSources(get().sources.map((x) => x.id)).catch(() => {});
    throw e;
  }
}

/** Files wait on the start page to be combined: no dashboard is made of the first one, only to be thrown away. */
export const isStaged = (s = get()) => s.phase === 'empty' && !s.profile && s.sources.length > 0;

/** Adds files beside what is open. With nothing open, one file opens as the dashboard's data, and several wait to be combined. A file whose name is already open takes that source's place. */
export async function addFiles(files: readonly File[]) {
  const [first] = files;
  if (!first) return;
  if (!get().profile && files.length === 1 && !isStaged()) return loadDataset(first);
  await working(`Reading ${first.name}…`, async () => {
    for (const f of files) {
      useSources.setState({ busy: `Reading ${f.name}…` });
      await hold();
      const same = get().sources.find((x) => x.name === f.name);
      if (same) await putBack(same.id, f).catch((e) => { throw new Error(`${f.name} is open already. ${said(e)}`); });
      else await add(f.name, { pulled: { from: 'file', at: new Date().toISOString() } }, (table) => loadFile(f, table)).catch((e) => { throw new Error(`${f.name} couldn't be added. ${said(e)}`); });
    }
  });
}

/** Files someone chose or dropped. One opens in the place of what is open; several go beside it, or wait on the start page to be combined. */
export function openFiles(files: readonly File[]) {
  const [first] = files;
  if (!first) return;
  if (files.length === 1 && !isStaged()) { if (get().profile) useApp.setState({ choosing: true }); return void loadDataset(first); }
  if (get().profile) { useApp.setState({ choosing: false, error: null }); useSources.setState({ open: true }); }
  void addFiles(files).catch(() => {});
}

/** Adds the data behind a link beside what is open: a file on the web, or a Hugging Face dataset. Only the website that holds it is contacted. With a part to pick, it waits for the person. */
export const addLink = (link: string, part?: string, limit = DEFAULT_ROW_CAP) => working('Finding the file…', async () => {
  const at = new Date().toISOString(), progress = (busy: string) => useSources.setState({ busy }), hub = await partsBehind(link, part);
  if (!hub) {
    const file = await download(resolveLink(link), progress);
    return void await add(file.name, { pulled: { from: 'link', at }, origin: { address: plainAddress(link) } }, (table) => loadFile(file, table));
  }
  if (!part && hub.ask) return useSources.setState({ choice: hub.choice });
  const { repo, parts, part: chosen } = hub.choice, x = parts.find((p) => p.id === chosen)!, name = `${repo} (${x.id})`;
  await add(name, { pulled: { from: 'link', at, ...(x.rows ? { totalRows: x.rows } : {}) }, origin: { address: `https://huggingface.co/datasets/${repo}` } }, (table) => loadParquetLinks(name, x.urls, Math.max(1, Math.floor(limit)), progress, table));
  useSources.setState({ choice: null });
});

/** Takes a corrected file in the place of a source. Its steps, and how it is combined, stay. */
async function putBack(id: string, file: File) {
  const was = find(id), beside = sourceTable('next'), quarters = await loadFile(file, beside);
  try {
    const seen = await runProfile(file.name, quarters, beside), gone = was.columns.filter((c) => !seen.columns.some((x) => x.name === c.name));
    if (gone.length) throw new Error(`${file.name} has no column ${gone.slice(0, 5).map((c) => `"${c.name}"`).join(', ')}, which ${was.name} has. Close ${was.name} first, or give the new file another name.`);
    const { steps: _, ...next } = await described(id, file.name, beside, quarters, { pulled: { from: 'file', at: new Date().toISOString() }, marked: was.columns });
    useApp.setState((s) => ({ sources: s.sources.map((x) => (x.id === id ? { ...next, steps: was.steps } : x)) }));
    useSources.setState((s) => ({ counts: Object.fromEntries(Object.entries(s.counts).filter(([k]) => k !== id)) }));
  } finally { await dropSources(get().sources.map((x) => x.id)).catch(() => {}); }
}
export const replaceSource = (id: string, file: File) => working(`Reading ${file.name}…`, async () => {
  await hold();
  await putBack(id, file);
});

/** Lets go of a source the dashboard isn't made of. */
export const removeSource = (id: string) => working('Closing it…', async () => {
  const gone = find(id), { sources, combined } = get();
  if (usedNow().includes(id)) throw new Error(combined ? `The dashboard is made of ${gone.name}. Take the sources apart first.` : `The dashboard reads ${gone.name}. Open other data to replace it.`);
  let left = sources.filter((x) => x.id !== id);
  // The one that is left is the data the dashboard reads already, so nothing has to be kept twice.
  if (left.length === 1 && get().profile && !combined && !left[0].steps.length && !left[0].datasetId) left = [];
  useApp.setState({ sources: left });
  await dropSources(left.map((x) => x.id));
});
/** The sources the dashboard reads now. */
export const usedNow = ({ sources, combined, profile } = get()): string[] => (combined ? combined.pipeline.sources.map((x) => x.id) : profile ? sources.slice(0, 1).map((x) => x.id) : []);
/** Lets go of files that wait to be combined. */
export async function dropStaged() {
  if (!isStaged()) return;
  useApp.setState({ sources: [], error: null });
  useSources.setState({ recipe: null, error: '', stopped: null, counts: {} });
  await dropSources();
}
/** How the open sources go together: what the person chose so far, over what is open now. */
export const recipeNow = (sources = sourcesNow(), chosen = useSources.getState().recipe, combined = get().combined): Recipe => keepUp(chosen, sources, combined?.pipeline);

// ---------- Cleaning one ----------

const alone = (x: OpenSource) => pipelineOf([x], { from: x.id, steps: [], grain: [] });
/** Tries the steps on its rows, and keeps them when they run. The dashboard has them once the sources are combined. */
async function clean(id: string, steps: CleanStep[]) {
  const next = { ...find(id), steps }, report = await withSilver(alone(next), id, async (_table, counted) => counted);
  useApp.setState((s) => ({ sources: s.sources.map((x) => (x.id === id ? { ...x, steps } : x)) }));
  useSources.setState((s) => ({ counts: { ...s.counts, [id]: report } }));
}
/** `reason`: why, when it wasn't the person who thought of it. */
export const addStep = (id: string, step: NewStep, reason = '') => working('Trying the step…', async () => {
  await hold();
  const { steps } = find(id);
  if (steps.length >= MAX_STEPS) throw new Error(`A source has at most ${MAX_STEPS} steps.`);
  await clean(id, [...steps, { ...step, id: `step_${crypto.randomUUID().slice(0, 8)}`, by: 'user', reason } as CleanStep]);
});
export const dropStep = (id: string, step: string) => working('Taking the step back…', async () => clean(id, find(id).steps.filter((x) => x.id !== step)));

/** Whether a source was cleaned otherwise, or read again, since the open data was made of it. */
export function isBehind({ sources, combined } = get()): boolean {
  return !!sources.length && !!combined?.pipeline.sources.some(({ id, pulled }) => (sources.find((x) => x.id === id)?.pulled.at ?? pulled.at) !== pulled.at || JSON.stringify(sources.find((x) => x.id === id)?.steps ?? []) !== JSON.stringify(combined.pipeline.silver.find((x) => x.source === id)?.steps ?? []));
}

// ---------- Combining ----------

/** Builds the table a pipeline describes and puts it where the dashboard reads. */
export async function land(sources: OpenSource[], given: Pipeline): Promise<BuildReport> {
  const filtered = filteredBy(), { profile: before, repair: was, fileName } = get(), { pipeline, repair } = was ? forDraft(given, was) : { pipeline: given, repair: undefined };
  if (repair) needsStay(pipeline.gold.columns.map((c) => c.name));
  const report = await buildPipeline(pipeline);
  if (get().profile !== before) { await dropPipeline(); throw new Error('Other data was opened meanwhile. Combine them again.'); }
  const from = pipeline.sources.find((x) => x.id === pipeline.gold.from)!, all = [from, ...pipeline.sources.filter((x) => x !== from)], kinds = new Set(all.map((x) => x.pulled.from));
  // Without an address: reading one source again would give other rows than these.
  await loadMade(repair ? fileName : goldName(all.map((x) => x.name)), 'Putting the combined rows in place…', { from: kinds.size === 1 ? from.pulled.from : 'file' }, landPipeline, {
    sources: { sources, combined: { pipeline, report }, ...(repair ? { repair } : {}) }, personal: pipeline.gold.columns.filter((c) => c.personal).map((c) => c.name),
    at: all.map((x) => x.pulled.at).sort()[0], said: all.length > 1 ? `Combined ${all.map((x) => x.name).join(', ')}` : `Cleaned ${from.name}`,
  });
  failed();
  useSources.setState({ recipe: null, told: lostFilters(filtered) });
  return report;
}
/** Which filters no longer hold, now that the dashboard reads other columns. '' when all do. */
function lostFilters(before: ReturnType<typeof filteredBy>): string {
  const now = new Set(filteredBy().map((f) => f.column)), lost = before.filter((f) => !now.has(f.column)).map((f) => f.label);
  if (!lost.length) return '';
  const told = `The ${lost.length === 1 ? 'filter' : 'filters'} on ${lost.join(', ')} ${lost.length === 1 ? "doesn't" : "don't"} fit the data any more, so ${lost.length === 1 ? "it isn't" : "they aren't"} applied.`;
  note(told);
  return told;
}
/** What the store said went wrong. It is told where the sources are, and not twice. */
function failed() {
  const { error, profile } = get();
  if (!error) return;
  if (!profile) useApp.setState({ error: null });
  throw new Error(error);
}
/** In a draft, its left-out columns stay out, and so does a new one that may say who someone is until somebody says otherwise. */
function forDraft(given: Pipeline, was: Repair): { pipeline: Pipeline; repair: Repair } {
  const every = withEvery(given).gold.columns, before = new Set([...(get().combined ? withEvery(get().combined!.pipeline).gold.columns.map((c) => c.name) : []), ...(get().profile?.columns.map((c) => c.name) ?? [])]);
  const back = new Set(was.gone.map((c) => c.name)), fresh = every.filter((c) => back.has(c.name) || (c.personal && !before.has(c.name))).map((c) => c.name);
  const names = new Set(every.map((c) => c.name)), leftOut = [...new Set([...was.leftOut, ...fresh])].filter((n) => names.has(n));
  return { pipeline: withoutColumns(given, new Set(leftOut)), repair: { ...was, leftOut, gone: was.gone.filter((c) => !names.has(c.name)), landed: true } };
}
const postJoin = () => get().combined?.pipeline.gold.steps.filter(isPostJoin) ?? [];

/** Makes one table of the sources and puts it where the dashboard reads. Refused, with the dashboard untouched, when its numbers would be wrong. Steps after the join stay. */
export const combine = (recipe: Recipe) => working('Combining the sources…', async () => {
  await hold();
  // In a draft, one source on its own is still made into its table: its columns may be other ones now.
  if (get().repair && recipe.uses.every((u) => u.how === 'leave')) { const x = find(recipe.from); return land(get().sources, withColumns({ ...alone(x), gold: { grain: recipe.grain, from: x.id, steps: postJoin(), columns: [] } })); }
  const { sources, pipeline } = follow(get().sources, recipe, postJoin()), out = new Set(recipe.uses.filter((u) => u.how === 'leave').map((u) => u.source));
  // What was left out is still left out when they are combined again, here or in Build, and after a reload.
  return land(sources.map(({ leftOut: _, ...x }) => (out.has(x.id) ? { ...x, leftOut: true as const } : x)), pipeline);
});

/** Builds the combined table again with other steps after its join. */
async function after(change: (steps: PostJoinStep[]) => PostJoinStep[]) {
  const { combined, sources } = get();
  if (!combined) throw new Error('Combine the sources first.');
  if (!sources.length) throw new Error("The sources aren't open any more. Open them and combine them again.");
  const { gold } = combined.pipeline, steps: GoldStep[] = [...gold.steps.filter((x) => !isPostJoin(x)), ...change(postJoin())];
  if (steps.length > MAX_STEPS) throw new Error(`A combined table has at most ${MAX_STEPS} steps.`);
  return land(sources, withColumns({ ...combined.pipeline, gold: { ...gold, steps } }));
}
export const addPostStep = (step: NewPostJoinStep) => working('Trying the step…', () => after((steps) => [...steps, { ...step, id: `step_${crypto.randomUUID().slice(0, 8)}`, by: 'user', reason: '' } as PostJoinStep]));
export const dropPostStep = (id: string) => working('Taking the step back…', () => after((steps) => steps.filter((x) => x.id !== id)));

/** The first source alone again, as it was read. The others stay open. */
export const separate = () => working('Taking the sources apart…', async () => {
  const { combined, repair } = get();
  if (repair) throw new Error('The draft is made of these sources. Leave the others out and combine again.');
  if (combined) await onItsOwn(combined.pipeline.gold.from);
});
/** Shows one of the open sources on the dashboard, as it was read. The others stay beside it, and so does what was chosen for combining them. */
export const openAlone = (id: string) => working('Opening it…', async () => {
  if (get().repair) throw new Error('The draft is made of these sources. Leave the others out and combine again.');
  await hold();
  const { combined, profile } = get(), recipe = useSources.getState().recipe ?? (combined ? recipeNow() : null);
  if (profile && !combined && usedNow()[0] === id) return;
  await onItsOwn(id);
  useSources.setState({ recipe });
});
async function onItsOwn(id: string) {
  const main = find(id), { sources } = get(), filtered = filteredBy();
  await loadMade(main.name, `Opening ${main.name}…`, { from: main.pulled.from, ...main.origin }, () => landSource(main.id), {
    sources: { sources: [main, ...sources.filter((x) => x !== main)], combined: null }, personal: main.columns.filter((c) => c.personal).map((c) => c.name), at: main.pulled.at, said: `Opened ${main.name} on its own`,
  }, main.pulled.totalRows);
  failed();
  useSources.setState({ recipe: null, told: lostFilters(filtered) });
}

// ---------- The registry ----------

export async function loadDatasets() {
  const of = useWorkspace.getState().current?.id ?? null;
  if (useSources.getState().of !== of) useSources.setState({ of, list: [], problem: '' });
  if (!of) return;
  const got = await stores().metadata.listDatasets(of).then((list) => ({ list, problem: '' }), (e: unknown) => ({ problem: said(e) }));
  if (useSources.getState().of === of) useSources.setState(got);
}
const inList = (id: string) => { const d = useSources.getState().list.find((x) => x.id === id); if (!d) throw new Error("This dataset isn't in the workspace any more."); return d; };

/** The file of a registered dataset, with what is known of its columns. The database says again whether this person may have it. */
async function fetched(d: Dataset): Promise<Told & { data: Blob; columns: { name: string; type: string; personal?: true }[] }> {
  const { metadata, snapshots } = stores();
  if (d.snapshot) {
    const at = d.verified ? await metadata.getPublished(d.snapshot.productId) : await metadata.getDraft(d.snapshot.productId), [{ columns, pulled }] = at.metadata.datasets;
    // The Data Product has moved on to other rows. They are another dataset, and never stand in for this one.
    if (at.snapshots[0].sha256 !== d.snapshot.sha256) throw new Error(`${d.name} is the data of an earlier version, which can't be opened from here.`);
    const bytes = await snapshots.open(here(), at.snapshots[0].sha256);
    return { data: new Blob([bytes as Uint8Array<ArrayBuffer>]), columns, marked: columns, datasetId: d.id, pulled: { from: 'product', at: pulled?.at ?? d.readAt, ...(pulled?.totalRows ? { totalRows: pulled.totalRows } : {}) } };
  }
  if (!d.file) throw new Error('Only its owner and Engineers can open this dataset.');
  const { sha256, columns, pulled } = d.file, bytes = await snapshots.open(here(), sha256);
  return { data: new Blob([bytes as Uint8Array<ArrayBuffer>]), columns, marked: columns, pulled, datasetId: d.id };
}

/** Adds a dataset of the workspace beside what is open, or opens it when nothing is. */
export const openDataset = (id: string) => working('Opening the dataset…', async () => {
  const d = inList(id);
  if (get().sources.some((x) => x.datasetId === id)) throw new Error(`${d.name} is open already.`);
  const { data, columns, ...told } = await fetched(d), into = async (table: string) => { await loadShared(data, columns, table); return []; };
  if (get().profile && !get().choosing) return void await add(d.name, told, into);
  const first = sourceId(d.name, get().sources.map((x) => x.id));
  // It is kept as a source from the start, so that what is made of it says which dataset it was.
  await loadMade(d.name, `Reading ${d.name} in your browser…`, { from: told.pulled.from }, async () => {
    await into(sourceTable(first));
    await landSource(first);
  }, { sources: { sources: [], combined: null }, personal: columns.filter((c) => c.personal).map((c) => c.name), at: told.pulled.at, said: `Opened ${d.name}` }, told.pulled.totalRows);
  const { error } = get();
  if (error) throw new Error(error);
  useApp.setState({ sources: [await described(first, d.name, sourceTable(first), [], told)] });
  await dropSources([first]);
});

/**
 * Puts the rows of a registered source back in its table, after a reload that didn't keep them. Found by its registry
 * id alone, and never by name or by file: without that dataset, or with other rows or columns in it, this throws.
 */
export async function reconnect(x: OpenSource): Promise<void> {
  const d = (await stores().metadata.listDatasets(here())).find((o) => o.id === x.datasetId);
  if (!d) throw new Error("Its dataset isn't in the workspace any more, or you can't open it.");
  const { data, columns, ...told } = await fetched(d), table = sourceTable(x.id);
  await loadShared(data, columns, table);
  const got = await described(x.id, x.name, table, [], told), shape = (o: OpenSource) => JSON.stringify([o.rows, o.columns.map((c) => [c.name, c.type])]);
  if (shape(got) !== shape(x)) throw new Error("Its dataset doesn't have the rows and columns this was made with.");
}

/**
 * The rows of a source a draft was made of, in a table of its own again: from the dataset it is, found by its registry id.
 * Null when it is none, or isn't the same any more: nothing else is put in its place.
 */
export async function openAgain(src: Pipeline['sources'][number], steps: CleanStep[], kept: { data: Blob; columns: { name: string; type: string }[] } | null): Promise<OpenSource | null> {
  const table = sourceTable(src.id), told: Told = { pulled: src.pulled, origin: src.origin, datasetId: src.datasetId, marked: src.columns };
  try {
    const d = kept ?? (src.datasetId ? await stores().metadata.listDatasets(here()).then((l) => l.find((o) => o.id === src.datasetId)).then((o) => (o ? fetched(o) : null)) : null);
    if (!d) return null;
    await loadShared(d.data, d.columns as never, table);
    const got = await described(src.id, src.name, table, [], told), shape = (c: Pipeline['sources'][number]['columns']) => JSON.stringify(c.map((x) => [x.name, x.type]));
    return shape(got.columns) === shape(src.columns) ? { ...got, columns: src.columns, steps } : null;
  } catch { return null; }
}
/** One table that is open or kept, as the only source of a draft. */
export const asOnly = (name: string, pulled: Pulled, marked: Told['marked'], from?: string): Promise<OpenSource> => { const id = sourceId(name, []); return described(id, name, from, [], { pulled, marked }); };

/**
 * Uploads one source to the workspace: raw as it was read, or Silver when it has steps, whose rows are then the cleaned
 * ones. Its owner and Engineers can open it, and never a Viewer.
 */
export const registerSource = (id: string, name: string, grain: string[] = []) => working('Copying its rows…', async () => {
  await hold();
  const workspace = here(), x = find(id), { metadata, snapshots } = stores(), pipeline = alone(x), clean = x.steps.length > 0;
  const { data, columns } = clean ? await withSilver(pipeline, id, (table) => exportData('Copy a cleaned source to the workspace', table)) : await exportData('Copy a source to the workspace', sourceTable(id));
  const marks = new Set(pipeline.gold.columns.filter((c) => c.personal).map((c) => c.name));
  useSources.setState({ busy: 'Saving it to the workspace…' });
  const saved = await snapshots.save(workspace, new Uint8Array(await data.arrayBuffer()));
  try {
    const made = await metadata.registerDataset(asked(), workspace, {
      name: name.trim(), layer: clean ? 'silver' : 'raw', grain, lineage: lineageOf(pipeline), ...(clean ? { pipeline } : {}),
      file: { sha256: saved.sha256, columns: columns.map((c) => ({ ...c, ...(marks.has(c.name) ? { personal: true as const } : {}) })), pulled: x.pulled },
    });
    // The open rows are what was kept, unless they still have to be cleaned.
    if (!clean) setDatasetIds((o) => (o.id === id ? made.id : o.datasetId));
    return made;
  } catch (e) {
    await snapshots.delete(workspace, saved.sha256).catch(() => {});
    throw e;
  } finally { await loadDatasets(); }
});

/** Says which registered dataset each source is, in what is open and in how it was combined, so that both are saved alike. */
function setDatasetIds(of: (source: Pipeline['sources'][number]) => string | undefined) {
  const as = <T extends Pipeline['sources'][number]>(x: T): T => { const { datasetId: _, ...rest } = x, datasetId = of(x); return (datasetId ? { ...rest, datasetId } : rest) as T; };
  useApp.setState(({ sources, combined }) => ({ sources: sources.map(as), combined: combined && { ...combined, pipeline: { ...combined.pipeline, sources: combined.pipeline.sources.map(as) } } }));
}

export const unregister = (id: string) => working('Removing it…', async () => {
  try { await stores().metadata.removeDataset(asked(), id); } finally { await loadDatasets(); }
  setDatasetIds((x) => (x.datasetId === id ? undefined : x.datasetId));
});

/** What is known of the data a draft was just made of, or null when it is one file nobody registered. */
export function factsNow(columns: readonly string[]): GoldFacts | null {
  const { sources, combined } = get();
  if (!combined && !sources[0]?.datasetId) return null;
  const pipeline = combined?.pipeline ?? { ...alone({ ...sources[0], steps: [] }) }, { grain } = pipeline.gold;
  return { grain: grain.every((g) => columns.includes(g)) ? grain : [], lineage: lineageOf(pipeline), ...(combined ? { pipeline } : {}) };
}
/** Says in the registry what a new draft's data was made from. The draft is there either way, so a failure is told and not thrown. */
export async function describeDraft(at: DraftAt, facts: GoldFacts | null): Promise<string | null> {
  if (!facts) return null;
  try { await stores().metadata.describeGold(asked(), at, facts); return null; } catch (e) { return `The draft is made, but the registry couldn't be told what its data came from: ${said(e)}`; }
}
