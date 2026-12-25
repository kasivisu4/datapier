// Keeps the work in this browser (IndexedDB), so a reload loses nothing. One piece of work: the last one open.
// Never saved: passwords, and the links files came from, since a link can let anyone in.
import { create } from 'zustand';
import type { DatasetProfile } from '../core/types';
import { exportData, loadShared } from '../engine/duckdb';
import type { SharedColumn } from '../core/share';
import { settledAnswers, settledChat } from './settled';
import { note, onLoaded, resume, useApp, type SavedState, type State } from './store';

/** @guide start 48 Come back later
 * Your work is saved in this browser as you go: the data, the definitions, the dashboard with its notes, and your questions. Reload, or close the tab, and it is there when you come back.
 *
 * - Only the last data you worked on is kept, and only on this computer.
 * - Very large data isn't copied. DataPier keeps the rest, and asks for the file again.
 * - A live ClickHouse query is never run without you: connect, and the dashboard comes back. Passwords are never saved with your work.
 * - [[Clear saved work]], in [[Settings]] under [[Data]], removes it all.
 */

type Status = 'off' | 'saving' | 'saved' | 'partly' | 'failed' | 'cleared';
interface SavedWork { v: 1; at: number; fileName: string; profile: DatasetProfile; liveSql: string; state: SavedState }
interface SavedData { fingerprint: string; data: Blob; columns: SharedColumn[] }

export const useAutosave = create<{
  status: Status;
  /** Why something isn't saved, in words. */
  why: string;
  /** Saved work whose data has to be opened again by the person. */
  waiting: { fileName: string; liveSql: string } | null;
}>(() => ({ status: 'off', why: '', waiting: null }));

/** Data past either size isn't copied: writing it would stall the tab, and the browser may refuse to keep it. */
const MAX_CELLS = 15_000_000;
const MAX_BYTES = 200 * 1024 ** 2;
const TOO_LARGE = 'The data is too large to keep in this browser. Everything else is saved: open the same file again to go on.';

// ---------- The store on disk ----------

const STORE = 'work';
let opened: Promise<IDBDatabase> | null = null;
const database = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('datapier', 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}).catch((e) => { opened = null; throw e; }));

async function transact<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = work(t.objectStore(STORE));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onerror = t.onabort = () => reject(t.error);
  });
}
const read = <T>(key: string) => transact<T>('readonly', (s) => s.get(key));

// ---------- What is saved ----------

const stateToSave = (s: State): SavedState => ({
  history: s.history, packId: s.packId, mode: s.mode, skipped: s.skipped, chat: settledChat(s.chat), answers: settledAnswers(s.answers),
  sqlText: s.sqlText, workspace: s.workspace, buildPanel: s.buildPanel,
});
const PARTS = ['history', 'packId', 'mode', 'skipped', 'chat', 'answers', 'sqlText', 'workspace', 'buildPanel', 'profile'] as const;

const canSave = (s: State) => s.phase === 'ready' && s.built && !!s.profile && !s.openedShare;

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
    const work: SavedWork = { v: 1, at: Date.now(), fileName: s.fileName, profile, liveSql: s.liveSql, state: stateToSave(s) };
    await transact('readwrite', (st) => { st.put(work, 'doc'); });
    let status: Status = 'saved', why = '';
    if (profile.live) why = 'The rows stay in ClickHouse. Connect again after a reload to go on.';
    else if (await read<string>('dataOf') !== profile.fingerprint) {
      if (profile.rows * profile.columns.length > MAX_CELLS) { status = 'partly'; why = TOO_LARGE; }
      else {
        const copy = await exportData('Copy the data to keep it in this browser');
        // Other data may have been opened while this was copied.
        if (useApp.getState().profile !== profile || stopped()) return;
        if (copy.data.size > MAX_BYTES) { status = 'partly'; why = TOO_LARGE; }
        else await transact('readwrite', (st) => { st.put({ fingerprint: profile.fingerprint, ...copy } satisfies SavedData, 'data'); st.put(profile.fingerprint, 'dataOf'); });
      }
    }
    if (!stopped()) useAutosave.setState({ status, why });
  } catch (e) {
    if (!stopped()) useAutosave.setState({ status: 'failed', why: `This browser wouldn't keep it: ${e instanceof Error ? e.message : String(e)}` });
  } finally {
    writing = false;
    if (stopped()) await wipe().catch(() => {});
    if (again) { again = false; void save(); }
  }
}

const wipe = () => transact('readwrite', (s) => { s.clear(); });

/** Remove everything kept in this browser. What is open stays open, and isn't saved again. */
export async function clearSaved() {
  paused = useApp.getState().profile;
  clearTimeout(timer);
  try {
    await wipe();
    useAutosave.setState({ status: 'cleared', why: '', waiting: null });
  } catch (e) {
    useAutosave.setState({ status: 'failed', why: `The saved work couldn't be removed: ${e instanceof Error ? e.message : String(e)}` });
  }
}

// ---------- Coming back ----------

const sameColumns = (a: DatasetProfile, b: DatasetProfile) =>
  a.columns.length === b.columns.length && a.columns.every((c) => b.columns.some((x) => x.name === c.name && x.type === c.type));

let started = false;
/** Start saving, and with `bringBack` open what was saved last time. */
export async function startAutosave(bringBack: boolean) {
  if (started || typeof indexedDB === 'undefined') return;
  started = true;
  useApp.subscribe((s, was) => {
    if (!canSave(s) || s.profile === paused || (canSave(was) && PARTS.every((k) => s[k] === was[k]))) return;
    if (useAutosave.getState().status !== 'saving') useAutosave.setState({ status: 'saving' });
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 400);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) void save(); });
  if (!bringBack) return;
  let work: SavedWork | undefined;
  try {
    work = await read<SavedWork>('doc');
    if (work?.v !== 1 || useApp.getState().phase !== 'empty') return;
    const kept = await read<SavedData>('data');
    if (useApp.getState().phase !== 'empty') return;
    if (work.liveSql || kept?.fingerprint !== work.profile.fingerprint) return wait(work);
    useApp.setState({ phase: 'loading', progress: 'Opening your saved work…' });
    await loadShared(kept.data, kept.columns);
    // A type CSV can't carry comes back as text, as it does in a share link.
    const types = new Map(kept.columns.map((c) => [c.name, c.type]));
    await resume(work.fileName, { ...work.profile, columns: work.profile.columns.map((c) => ({ ...c, type: types.get(c.name) ?? c.type })) }, work.state, work.profile.fingerprint);
  } catch (e) {
    useApp.setState({ phase: 'empty', profile: null, fileName: '', error: work ? `Your saved work couldn't be opened: ${e instanceof Error ? e.message : String(e)}` : null });
  }
}

/** The data isn't here, so the rest waits until the person opens it again. Other data opened first replaces it. */
function wait(work: SavedWork) {
  useAutosave.setState({ waiting: { fileName: work.fileName, liveSql: work.liveSql } });
  onLoaded(async (profile) => {
    onLoaded(null);
    useAutosave.setState({ waiting: null });
    if (!sameColumns(profile, work.profile) || !!profile.live !== !!work.profile.live) return false;
    await resume(useApp.getState().fileName, profile, work.state, work.profile.fingerprint);
    note('Picked up where you left off.');
    return true;
  });
}
