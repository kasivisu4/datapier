// Keeps what someone changed in an open draft in this browser until they save it, so that a reload or another draft opened
// by mistake loses nothing. Each version of each Data Product has its own (IndexedDB, app/autosave.ts), for this person in
// this workspace. Nothing is sent: the draft everyone sees changes on Save changes, and is then checked as before.
import { create } from 'zustand';
import { sourceTable, type OpenSource } from '../core/pipeline';
import type { DraftVersion } from '../core/stores';
import { dropSources, exportData, loadShared } from '../engine/duckdb';
import { keptHere, MAX_BYTES, MAX_CELLS, type SavedData } from './autosave';
import { hasChanges } from './products';
import { land, useSources } from './sources';
import { bringBack, note, useApp, type State } from './store';

/** @guide products 12 Changes you haven't saved
 * What you change in a draft is kept in this browser as you go, for each version of each Data Product. Reload, or open something else, and it is there when you open the draft again: a line over it says so, with [[Discard my changes]]. Nobody else sees it until you click [[Save changes]].
 *
 * If someone saved the draft meanwhile, you see theirs, and [[Use my changes]] puts yours over it.
 */

interface Kept {
  v: 1; at: number; revision: number;
  history: State['history']['present']; reviewed: State['reviewed'];
  /** Its data was being put right too: how, with the rows of each source kept beside this. */
  data?: Pick<State, 'sources' | 'combined' | 'repair'>;
}
export const useDraftKept = create<{
  /** The open draft it is about. */
  of: string | null;
  /** `saved`: what is on screen is kept. `partly`: all but the new rows, which are too large. */
  status: 'off' | 'saved' | 'partly' | 'failed';
  /** `back`: what was kept is on screen. `other`: someone saved the draft since, so it waits. */
  found: 'back' | 'other' | null;
  when: number;
}>(() => ({ of: null, status: 'off', found: null, when: 0 }));

const NOTHING = { of: null, status: 'off', found: null, when: 0 } as const;
export const keyOf = (d: Pick<DraftVersion, 'productId' | 'version'>) => `draft:${d.productId}:${d.version}`;
const open = () => { const { product } = useApp.getState(); return product?.kind === 'draft' ? product.at : null; };
const forget = (key: string) => keptHere.forget((k) => k === key || k.startsWith(`${key}:`));
/** The rows of a source, whichever way it is cleaned. */
const rowsOf = (x: OpenSource) => JSON.stringify([x.id, x.name, x.pulled.at, x.rows]);

let timer: ReturnType<typeof setTimeout> | undefined, writing: Promise<void> | null = null;
/** Keeps what is on screen now. One at a time: a change made meanwhile is kept by the next. */
export async function keepDraft(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (writing) { await writing; return keepDraft(); }
  writing = keep().finally(() => { writing = null; });
  return writing;
}
async function keep() {
  const at = open(), s = useApp.getState();
  if (!at || at === dropped || s.phase !== 'ready' || !keptHere.on() || useDraftKept.getState().found === 'other') return;
  const key = keyOf(at);
  try {
    if (!hasChanges(s)) { await forget(key); return void (open() === at && useDraftKept.setState({ status: 'off', found: null })); }
    let status: 'saved' | 'partly' = 'saved', data: Kept['data'];
    if (s.repair?.landed) {
      if (await keepRows(key, s.sources)) data = { sources: s.sources, combined: s.combined, repair: s.repair };
      else status = 'partly';
    }
    await keptHere.write(key, { v: 1, at: Date.now(), revision: at.revision, history: s.history.present, reviewed: s.reviewed, ...(data ? { data } : {}) } satisfies Kept);
    // Saved, or closed, while it was written.
    if (open()?.productId === at.productId && open()!.revision !== at.revision) return void await forget(key);
    if (open() === at) useDraftKept.setState({ of: at.productId, status });
  } catch { if (open() === at) useDraftKept.setState({ status: 'failed' }); }
}
async function keepRows(key: string, sources: readonly OpenSource[]): Promise<boolean> {
  if (sources.reduce((n, x) => n + x.rows * x.columns.length, 0) > MAX_CELLS) return false;
  let left = MAX_BYTES;
  for (const x of sources) {
    const at = `${key}:${x.id}`, had = await keptHere.read<SavedData>(at);
    const copy = had?.fingerprint === rowsOf(x) ? had : { fingerprint: rowsOf(x), ...await exportData('Keep a source of the draft in this browser', sourceTable(x.id)) };
    left -= copy.data.size;
    if (left < 0) return false;
    if (copy !== had) await keptHere.write(at, copy);
  }
  return true;
}

/** A draft was opened: what was changed in it before comes back, or waits when someone saved it since. */
export async function findKept() {
  const at = open();
  if (!at || !keptHere.on()) return;
  const kept = await keptHere.read<Kept>(keyOf(at)).catch(() => undefined);
  if (open() !== at || kept?.v !== 1) return;
  if (kept.revision !== at.revision) return useDraftKept.setState({ of: at.productId, status: 'off', found: 'other', when: kept.at });
  await useKept();
}
/** Puts the kept changes on screen, over the draft as it is stored now. */
export async function useKept() {
  const at = open();
  if (!at) return;
  const key = keyOf(at), kept = await keptHere.read<Kept>(key);
  if (kept?.v !== 1 || open() !== at) return;
  let lost = false;
  if (kept.data) {
    useSources.setState({ busy: 'Opening the data you were changing…', error: '' });
    try {
      for (const x of kept.data.sources) {
        const rows = await keptHere.read<SavedData>(`${key}:${x.id}`);
        if (rows?.fingerprint !== rowsOf(x)) throw new Error('Its rows were not kept.');
        await loadShared(rows.data, rows.columns, sourceTable(x.id));
      }
      if (open() !== at) return;
      const { sources, combined, repair } = kept.data;
      useApp.setState({ sources, combined, repair });
      await land(sources, combined!.pipeline);
    } catch {
      lost = true;
      useApp.setState({ sources: [], combined: null, repair: null });
      await dropSources().catch(() => {});
    } finally { useSources.setState({ busy: '' }); }
    if (open() !== at) return;
  }
  await bringBack(kept.history, kept.reviewed);
  useDraftKept.setState({ of: at.productId, status: lost ? 'partly' : 'saved', found: 'back', when: kept.at });
  if (lost) note("The corrected data of this draft wasn't kept in this browser. Your other changes are here.");
}
/** Whether what is open can be left without losing anything: nothing was changed, or this browser has all of it. */
export async function safeToLeave(): Promise<boolean> {
  if (!hasChanges()) return true;
  await keepDraft();
  return useDraftKept.getState().status === 'saved';
}
/** What is on screen of this draft was let go of, and isn't kept while the draft opens again. */
let dropped: DraftVersion | null = null;
/** Lets go of them, and shows the draft as it is stored. `again` opens it. */
export async function dropKept(again: () => Promise<unknown>) {
  const at = open();
  if (!at) return;
  clearTimeout(timer);
  dropped = at;
  await writing;
  await forget(keyOf(at));
  const other = useDraftKept.getState().found === 'other';
  useDraftKept.setState({ ...NOTHING });
  // Nothing of theirs is on screen when it only waited.
  if (!other) await again();
}
/** The person chose to lose what they changed, or it was saved or deleted. */
export const forgetDraft = async (d: Pick<DraftVersion, 'productId' | 'version'>) => { clearTimeout(timer); timer = undefined; dropped = open(); await writing; if (keptHere.on()) await forget(keyOf(d)).catch(() => {}); };

// A change made just before the tab closes is still on its way.
if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) void keepDraft(); });

useApp.subscribe?.((s, was) => {
  const at = s.product?.kind === 'draft' ? s.product.at : null, before = was.product?.kind === 'draft' ? was.product.at : null;
  if (at?.productId !== before?.productId || at?.version !== before?.version) { clearTimeout(timer); useDraftKept.setState({ ...NOTHING, of: at?.productId ?? null }); }
  if (!at || s.phase !== 'ready' || (s.history.present === was.history.present && s.reviewed === was.reviewed && s.repair === was.repair && s.combined === was.combined && at === before)) return;
  clearTimeout(timer);
  timer = setTimeout(() => void keepDraft(), 400);
});
