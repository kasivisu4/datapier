// Keeps the work in this browser (IndexedDB), so a reload loses nothing: for each workspace, the last one open.
// Never saved: passwords, and the links files came from, since a link can let anyone in.
// Its metadata also goes to the person's account, for another computer: only what core/metadata.ts lists, so the data,
// results, statistics, SQL and the conversation stay here.
import { create } from 'zustand';
import type { DatasetProfile } from '../core/types';
import { sourceTable, type OpenSource } from '../core/pipeline';
import { dropSources, exportData, loadShared } from '../engine/duckdb';
import { isNote, type Tile } from '../core/layout';
import { layoutOfMetadata, toMetadata, type ProductMetadata } from '../core/metadata';
import { staysHere } from '../core/questionSpec';
import { briefFrom, sharedColumns, type SharedColumn } from '../core/share';
import type { SavedWork as AccountWork } from '../core/stores';
import { packById } from '../domain';
import { madeWith } from '../spec/versions';
import { DEMO } from './demo';
import { useAccount, useWorkspace } from './person';
import { settledAnswers, settledChat } from './settled';
import { reconnect } from './sources';
import { closeData, computeImpacts, isGuest, note, onLoaded, resume, tiles, useApp, type SavedState, type State } from './store';
import { asked, stores } from './workspace';

/** @guide start 48 Come back later
 * Your work is saved in this browser as you go: the data, the definitions, the dashboard with its notes, and your questions. Reload, or close the tab, and it is there when you come back.
 *
 * Your account keeps the dashboard too, without the data. On another computer, open the same file and it comes back.
 *
 * - Only the last data you worked on is kept, for each workspace you are in.
 * - Questions, notes only for you, and SQL stay on this computer.
 * - With several sources open, each of them is kept, as long as together they aren't very large.
 * - Very large data isn't copied. DataPier keeps the rest, and asks for the file again.
 * - A live ClickHouse query is never run without you: connect, and the dashboard comes back. Passwords are never saved with your work.
 * - [[Clear saved work]], in [[Settings]] under [[Data]], removes it from the browser and your account.
 */

type Status = 'off' | 'saving' | 'saved' | 'partly' | 'failed' | 'cleared';
interface SavedWork { v: 1; at: number; fileName: string; profile: DatasetProfile; liveSql: string; state: SavedState; /** When the account last got it. */ synced?: string }
export interface SavedData { fingerprint: string; data: Blob; columns: SharedColumn[] }
/** Which rows of each source are kept, by its id. */
type SavedSources = Record<string, string>;

export const useAutosave = create<{
  status: Status;
  /** Why something isn't saved, in words. */
  why: string;
  /** Why the account doesn't have it, in words. */
  account: string;
  /** Saved work whose data has to be opened again by the person. `here`: other work, older, whose data is in this browser. */
  waiting: { fileName: string; liveSql: string; here?: string } | null;
}>(() => ({ status: 'off', why: '', account: '', waiting: null }));

/** Data past either size isn't copied: writing it would stall the tab, and the browser may refuse to keep it. */
export const MAX_CELLS = 15_000_000;
export const MAX_BYTES = 200 * 1024 ** 2;
const TOO_LARGE = 'The data is too large to keep in this browser. Everything else is saved: open the same file again to go on.';
const TOO_MANY = 'The files your data was combined from are too large to keep in this browser. The combined data and everything else is saved.';

// ---------- The store on disk ----------

const STORE = 'work';
let opened: Promise<IDBDatabase> | null = null;
const database = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('datapier', 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}).catch((e) => { opened = null; throw e; }));

/** The demo keeps its work here instead, for coming back to it from a Data Product. It never sees what is on the disk. */
const memory = new Map<string, unknown>();
const inMemory = {
  get: (k: string) => ({ result: memory.get(k) }), put: (v: unknown, k: string) => { memory.set(k, v); }, delete: (k: string) => { memory.delete(k); },
} as unknown as IDBObjectStore;

async function transact<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  if (DEMO) return work(inMemory)?.result;
  const db = await database();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = work(t.objectStore(STORE));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onerror = t.onabort = () => reject(t.error);
  });
}
/** Whose work it is, and in which workspace: two people at one computer never see each other's. */
const placeNow = () => { const u = useAccount.getState().user, w = useWorkspace.getState().current; return u && w ? `${u.id}/${w.id}/` : null; };
let place = '';
const read = <T>(key: string) => transact<T>('readonly', (s) => s.get(place + key));

// ---------- What is saved ----------

const stateToSave = (s: State): SavedState => ({
  history: s.history, packId: s.packId, mode: s.mode, skipped: s.skipped, chat: settledChat(s.chat), answers: settledAnswers(s.answers),
  sqlText: s.sqlText, workspace: s.workspace, buildPanel: s.buildPanel, pulled: s.pulled, sources: s.sources, combined: s.combined,
});
const PARTS = ['history', 'packId', 'mode', 'skipped', 'chat', 'answers', 'sqlText', 'workspace', 'buildPanel', 'profile', 'sources', 'combined'] as const;
/** The same id can be another file later, read at another time. */
const rowsOf = (x: OpenSource) => JSON.stringify([x.name, x.pulled.at, x.rows, ...(x.datasetId ? [x.datasetId] : [])]);

const canSave = (s: State) => s.phase === 'ready' && s.built && !!s.profile && !isGuest(s);

let timer: ReturnType<typeof setTimeout> | undefined;
let writing = false, again = false;
/** After "Clear saved work": this data is not saved again. */
let paused: DatasetProfile | null = null;

async function save() {
  clearTimeout(timer);
  timer = undefined;
  if (writing) { again = true; return; }
  const s = useApp.getState();
  if (!canSave(s) || s.profile === paused) return;
  const profile = s.profile!;
  const stopped = () => paused === profile;
  writing = true;
  try {
    const work: SavedWork = { v: 1, at: Date.now(), fileName: s.fileName, profile, liveSql: s.liveSql, state: stateToSave(s), ...(synced ? { synced } : {}) };
    await transact('readwrite', (st) => { st.put(work, `${place}doc`); });
    let status: Status = 'saved', why = '';
    if (profile.live) why = 'The rows stay in ClickHouse. Connect again after a reload to go on.';
    else if (await read<string>('dataOf') !== profile.fingerprint) {
      if (profile.rows * profile.columns.length > MAX_CELLS) { status = 'partly'; why = TOO_LARGE; }
      else {
        const copy = await exportData('Copy the data to keep it in this browser');
        // Other data may have been opened while this was copied.
        if (useApp.getState().profile !== profile || stopped()) return;
        if (copy.data.size > MAX_BYTES) { status = 'partly'; why = TOO_LARGE; }
        else await transact('readwrite', (st) => { st.put({ fingerprint: profile.fingerprint, ...copy } satisfies SavedData, `${place}data`); st.put(profile.fingerprint, `${place}dataOf`); });
      }
    }
    if (status === 'saved' && !profile.live && !(await saveSources(s.sources, profile))) { status = 'partly'; why = TOO_MANY; }
    if (!stopped()) { useAutosave.setState({ status, why }); sendSoon(); }
  } catch (e) {
    if (!stopped()) useAutosave.setState({ status: 'failed', why: `This browser wouldn't keep it: ${e instanceof Error ? e.message : String(e)}` });
  } finally {
    writing = false;
    if (stopped()) await wipe().catch(() => {});
    if (again) { again = false; void save(); }
  }
}

/**
 * Keeps the rows of each source that aren't kept yet, and lets go of those of sources that were closed. The combined
 * data is kept too, so together they may be as large as one file. False when they are larger: then none is kept.
 */
async function saveSources(sources: readonly OpenSource[], profile: DatasetProfile): Promise<boolean> {
  const had = await read<SavedSources>('sources') ?? {}, now: SavedSources = Object.fromEntries(sources.map((x) => [x.id, rowsOf(x)]));
  const forget = async (ids: string[], left: SavedSources) => { if (ids.length) await transact('readwrite', (st) => { for (const id of ids) st.delete(`${place}source:${id}`); st.put(left, `${place}sources`); }); };
  await forget(Object.keys(had).filter((id) => had[id] !== now[id]), Object.fromEntries(Object.entries(had).filter(([id, rows]) => rows === now[id])));
  const whole = sources.reduce((n, x) => n + x.rows * x.columns.length, profile.rows * profile.columns.length);
  let left = MAX_BYTES;
  for (const x of sources) {
    const key = `source:${x.id}`, kept = had[x.id] === now[x.id] ? await read<SavedData>(key) : undefined;
    if (whole > MAX_CELLS || left < 0) break;
    const copy = kept ?? { fingerprint: now[x.id], ...await exportData('Copy a source to keep it in this browser', sourceTable(x.id)) };
    // Closed, or other data opened, while it was copied: the next save has what is there now.
    if (!useApp.getState().sources.some((o) => o.id === x.id && rowsOf(o) === now[x.id])) return true;
    left -= copy.data.size;
    if (left < 0) break;
    if (!kept) {
      const index = { ...await read<SavedSources>('sources'), [x.id]: now[x.id] };
      await transact('readwrite', (st) => { st.put(copy satisfies SavedData, `${place}${key}`); st.put(index, `${place}sources`); });
    }
  }
  if (whole <= MAX_CELLS && left >= 0) return true;
  await forget(sources.map((x) => x.id), {});
  return false;
}
/**
 * Puts the sources back in their tables: from the copy kept here, or else from the workspace, for one that is registered.
 * All of them or none: with one missing, they can't be combined another way. `lost`: what to say of a registered one
 * that couldn't be had. Nothing else is put in its place.
 */
async function sourcesBack(saved: SavedState): Promise<Pick<SavedState, 'sources' | 'combined'> & { lost?: string }> {
  const { sources = [], combined = null } = saved;
  // What was open meanwhile may have had some of its own.
  await dropSources().catch(() => {});
  let at: OpenSource | undefined;
  try {
    for (const x of sources) {
      at = x;
      const kept = await read<SavedData>(`source:${x.id}`);
      if (kept?.fingerprint === rowsOf(x)) await loadShared(kept.data, kept.columns, sourceTable(x.id));
      else if (x.datasetId) await reconnect(x);
      else throw new Error('It was not kept.');
    }
    return { sources, combined };
  } catch (e) {
    await dropSources().catch(() => {});
    return { sources: [], combined, ...(at?.datasetId ? { lost: `${at.name} couldn't be opened again from the workspace. ${e instanceof Error ? e.message : String(e)}` } : {}) };
  }
}

/** The person's own work as it is kept here, while something else is open: the one file it was, with every column. */
export async function myWorkKept() {
  const [work, kept] = await Promise.all([read<SavedWork>('doc'), read<SavedData>('data')]);
  if (work?.v !== 1 || work.liveSql || kept?.fingerprint !== work.profile.fingerprint) return null;
  const { sources, combined, pulled } = work.state;
  return { fileName: work.fileName, profile: work.profile, data: kept.data, columns: kept.columns, combined: !!combined || !!sources?.length, pulled: { from: pulled?.from ?? 'file' as const, at: pulled?.at ?? new Date(work.at).toISOString() } };
}
/** The rows of one source of that work: the same file, read at the same time. */
export async function sourceKept(src: Pick<OpenSource, 'name' | 'pulled'>): Promise<Pick<SavedData, 'data' | 'columns'> | null> {
  const x = (await read<SavedWork>('doc'))?.state.sources?.find((o) => o.name === src.name && o.pulled.at === src.pulled.at), kept = x && await read<SavedData>(`source:${x.id}`);
  return kept?.fingerprint === (x && rowsOf(x)) && kept ? { data: kept.data, columns: kept.columns } : null;
}
/** Other things of this person in this workspace, beside their work. They go with it when the saved work is cleared. */
const DRAFTS = 'drafts';
export const keptHere = {
  read,
  on: () => started,
  write: async (key: string, value: unknown) => { const keys = new Set(await read<string[]>(DRAFTS)); await transact('readwrite', (st) => { st.put(value, place + key); st.put([...keys.add(key)], place + DRAFTS); }); },
  forget: async (gone: (key: string) => boolean) => { const keys = await read<string[]>(DRAFTS) ?? []; await transact('readwrite', (st) => { for (const k of keys.filter(gone)) st.delete(place + k); st.put(keys.filter((k) => !gone(k)), place + DRAFTS); }); },
};

const wipe = async () => {
  const sources = Object.keys(await read<SavedSources>('sources') ?? {}).map((id) => `source:${id}`);
  await transact('readwrite', (s) => { for (const k of ['doc', 'data', 'dataOf', 'sources', ...sources]) s.delete(place + k); });
};

// ---------- The account ----------

/** Each save is one line in the workspace's audit log, so changes made one after another go together. */
const ACCOUNT_WAIT = 8000;
let sending: ReturnType<typeof setTimeout> | undefined;
let sent = '', synced = '';

/** Where the data came from, without the address and the query. */
export const pulledOf = ({ pulled: p }: Pick<State, 'pulled'>) => (p ? { pulled: { from: p.from, at: p.at, ...(p.totalRows ? { totalRows: p.totalRows } : {}) } } : {});
function metadataOf(s: State): ProductMetadata {
  const shown = tiles(), ids = new Set(shown.map((t) => t.id));
  return toMetadata({
    made: madeWith(packById(s.packId)), dataset: { id: 'main', name: s.fileName.slice(0, 200), columns: s.profile!.columns, ...pulledOf(s) }, doc: s.history.present,
    tiles: [...shown, ...s.history.present.layout.tiles.filter((t) => !ids.has(t.id))],
  }).metadata;
}
const sendSoon = () => { clearTimeout(sending); sending = setTimeout(() => void send(), ACCOUNT_WAIT); };

async function send() {
  clearTimeout(sending);
  sending = undefined;
  const s = useApp.getState(), workspace = useWorkspace.getState().current?.id;
  if (!canSave(s) || !workspace || s.profile === paused) return;
  const profile = s.profile;
  try {
    const metadata = metadataOf(s), text = JSON.stringify(metadata);
    if (text === sent) return;
    const { savedAt } = await stores().metadata.saveWork(asked(), workspace, metadata);
    sent = text;
    synced = savedAt;
    useAutosave.setState({ account: '' });
    if (paused === profile) return void await stores().metadata.deleteWork(asked(), workspace);
    // Known here too, so that what this browser has isn't taken for older than the account's.
    const doc = await read<SavedWork>('doc');
    if (doc) await transact('readwrite', (st) => { st.put({ ...doc, synced }, `${place}doc`); });
  } catch (e) {
    useAutosave.setState({ account: e instanceof Error ? e.message : String(e) });
  }
}

/** Saves what is waiting, before the page goes away. */
export async function saveNow() { if (timer) await save(); if (sending) await send(); }

/** Remove this work from the browser and the account. What is open stays open, and isn't saved again. */
export async function clearSaved() {
  paused = useApp.getState().profile;
  clearTimeout(timer);
  clearTimeout(sending);
  sending = undefined;
  try {
    await wipe();
    await keptHere.forget(() => true);
    sent = synced = '';
    const workspace = useWorkspace.getState().current?.id;
    if (workspace) await stores().metadata.deleteWork(asked(), workspace);
    useAutosave.setState({ status: 'cleared', why: '', waiting: null });
  } catch (e) {
    useAutosave.setState({ status: 'failed', why: `The saved work couldn't be removed: ${e instanceof Error ? e.message : String(e)}` });
  }
}

// ---------- Coming back ----------

const sameColumns = (a: SharedColumn[], b: SharedColumn[]) => a.length === b.length && a.every((c) => b.some((x) => x.name === c.name && x.type === c.type));

/** Charts and notes only this browser has: they are written as SQL, or are only for the person. */
const onlyHere = (t: Tile) => isNote(t) || !!staysHere(t);

/** Saved metadata as a dashboard over this data. `mine`: what this browser has, whose own charts, notes and questions stay. */
function stateFrom(m: ProductMetadata, profile: DatasetProfile, mine?: SavedState): SavedState {
  const pack = packById(m.made.pack.id), layout = layoutOfMetadata(m), ids = new Set(layout.tiles.map((t) => t.id)), brief = briefFrom(m, pack, profile);
  const kept = mine?.history.present.layout.tiles.filter((t) => onlyHere(t) && !ids.has(t.id)) ?? [];
  return {
    mode: 'hybrid', skipped: [], chat: [], answers: {}, sqlText: pack.sqlExamples(brief)[0]?.sql ?? '', workspace: 'explore', buildPanel: 'summary', ...mine, packId: pack.id,
    history: { present: { brief, layout: { ...layout, tiles: [...layout.tiles, ...kept] } }, past: [] },
  };
}

let started = false;
/** Start saving, and with `bringBack` open what was saved last time. Call it once someone is in a workspace. */
export async function startAutosave(bringBack: boolean) {
  const at = placeNow();
  if (started || !at || typeof indexedDB === 'undefined') return;
  started = true;
  place = at;
  useApp.subscribe((s, was) => {
    if (!canSave(s) || s.profile === paused || (canSave(was) && PARTS.every((k) => s[k] === was[k]))) return;
    if (useAutosave.getState().status !== 'saving') useAutosave.setState({ status: 'saving' });
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 400);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void saveNow(); });
  window.addEventListener('online', () => { if (useAutosave.getState().account) void send(); });
  if (bringBack) await comeBack();
}

/** How long the account may take before the work in this browser opens without it. */
const ACCOUNT_LATE = 4000;
const accountWork = (): Promise<AccountWork | null> => Promise.race([
  stores().metadata.getWork(useWorkspace.getState().current!.id).catch(() => null),
  new Promise<null>((done) => setTimeout(() => done(null), ACCOUNT_LATE)),
]);

/** Close a Data Product, or what was shared, and open the person's own work again. */
export async function backToMyWork() {
  closeData();
  if (started) await comeBack();
}

async function comeBack() {
  let work: SavedWork | undefined;
  try {
    await adoptOld();
    const [found, theirs] = await Promise.all([read<SavedWork>('doc'), accountWork()]);
    work = found?.v === 1 ? found : undefined;
    if (useApp.getState().phase !== 'empty') return;
    synced = work?.synced ?? '';
    // Saved to the account since this browser last did: on another computer.
    const newer = theirs && theirs.savedAt !== work?.synced ? theirs : null;
    if (!work) return newer ? waitForAccount(newer.metadata) : undefined;
    if (newer && !sameColumns(newer.metadata.datasets[0].columns, sharedColumns(work.profile.columns))) return waitForAccount(newer.metadata, work);
    await openHere(work, newer);
  } catch (e) {
    failed(work, e);
  }
}
const failed = (work: SavedWork | undefined, e: unknown) => useApp.setState({ phase: 'empty', profile: null, fileName: '', error: work ? `Your saved work couldn't be opened: ${e instanceof Error ? e.message : String(e)}` : null });

/** Work saved before there were accounts goes to the first person who signs in here. */
async function adoptOld() {
  const old = await transact<SavedWork>('readonly', (s) => s.get('doc'));
  if (!old || (await read('doc'))) return;
  const data = await transact<SavedData>('readonly', (s) => s.get('data'));
  await transact('readwrite', (s) => {
    s.put(old, `${place}doc`);
    if (data) { s.put(data, `${place}data`); s.put(data.fingerprint, `${place}dataOf`); }
    for (const k of ['doc', 'data', 'dataOf']) s.delete(k);
  });
}

/** Opens the work kept in this browser, with the newer dashboard from the account when there is one. */
async function openHere(work: SavedWork, newer: AccountWork | null = null) {
  const kept = await read<SavedData>('data');
  if (useApp.getState().phase !== 'empty') return;
  if (work.liveSql || kept?.fingerprint !== work.profile.fingerprint) return wait(work);
  useApp.setState({ phase: 'loading', progress: 'Opening your saved work…' });
  await loadShared(kept.data, kept.columns);
  // A type CSV can't carry comes back as text, as it does in a share link.
  const types = new Map(kept.columns.map((c) => [c.name, c.type]));
  const profile = { ...work.profile, columns: work.profile.columns.map((c) => ({ ...c, type: types.get(c.name) ?? c.type })) };
  const { lost, ...back } = await sourcesBack(work.state), state = { ...work.state, ...back };
  await resume(work.fileName, profile, newer ? stateFrom(newer.metadata, profile, state) : state, work.profile.fingerprint);
  if (lost) note(lost);
  if (!newer) return;
  synced = newer.savedAt;
  note('Brought in the changes you made on another computer.');
  await computeImpacts();
}
/** From the start page: the older work, instead of the one the account has. */
export async function openWorkHere() {
  onLoaded(null);
  useAutosave.setState({ waiting: null });
  const work = await read<SavedWork>('doc').catch(() => undefined);
  if (work) await openHere(work).catch((e) => failed(work, e));
}

/** What was just opened, whatever the saved work was made of. */
const openNow = () => { const { pulled, sources, combined } = useApp.getState(); return { pulled, sources, combined }; };

/** The data isn't here, so the rest waits until the person opens it again. Other data opened first replaces it. */
function wait(work: SavedWork) {
  useAutosave.setState({ waiting: { fileName: work.fileName, liveSql: work.liveSql } });
  onLoaded(async (profile) => {
    const fits = sameColumns(profile.columns, work.profile.columns) && !!profile.live === !!work.profile.live;
    // One of the files it was combined from: the rest of them may still come.
    if (!fits && work.state.sources?.some((x) => sameColumns(sharedColumns(profile.columns), x.columns))) return false;
    onLoaded(null);
    useAutosave.setState({ waiting: null });
    if (!fits) return false;
    await resume(useApp.getState().fileName, profile, { ...work.state, ...openNow() }, work.profile.fingerprint);
    note('Picked up where you left off.');
    return true;
  });
}

/** The same for work from another computer, whose data this browser never had. */
function waitForAccount(m: ProductMetadata, here?: SavedWork) {
  const [{ name, columns }] = m.datasets;
  useAutosave.setState({ waiting: { fileName: name, liveSql: '', ...(here ? { here: here.fileName } : {}) } });
  onLoaded(async (profile) => {
    onLoaded(null);
    useAutosave.setState({ waiting: null });
    if (!sameColumns(sharedColumns(profile.columns), columns)) return false;
    await resume(useApp.getState().fileName, profile, { ...stateFrom(m, profile), ...openNow() }, profile.fingerprint);
    note('Picked up where you left off on another computer.');
    void computeImpacts();
    return true;
  });
}
