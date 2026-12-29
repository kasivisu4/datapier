// The workspace's shared measures: the list, defining and changing one, and taking one into the dashboard that is open.
// A dashboard holds its own copy, so a change here reaches it only when someone takes the newer one.
import { create } from 'zustand';
import { mayIdentify } from '../core/personal';
import { quoteIdent } from '../core/pack';
import { MAX_MEASURES_USED, measureProblem, measureSql, readMeasure, type MeasureSpec, type SharedMeasure, type UsedMeasure } from '../core/sharedMeasures';
import { query } from '../engine/duckdb';
import { useWorkspace } from './person';
import { dispatch, pack, refresh, tileSpec, tiles, useApp } from './store';
import { asked, stores } from './workspace';

export const useMeasures = create<{ of: string | null; list: SharedMeasure[]; problem: string }>(() => ({ of: null, list: [], problem: '' }));
const here = () => { const { current } = useWorkspace.getState(); if (!current) throw new Error('Open a workspace first.'); return current.id; };

export async function loadMeasures() {
  const of = useWorkspace.getState().current?.id ?? null;
  if (useMeasures.getState().of !== of) useMeasures.setState({ of, list: [], problem: '' });
  if (!of) return;
  const got = await stores().metadata.listMeasures(of).then((list) => ({ list, problem: '' }), (e: unknown) => ({ problem: e instanceof Error ? e.message : String(e) }));
  // Another workspace may be open by now.
  if (useMeasures.getState().of === of) useMeasures.setState(got);
}
const inList = (id: string) => { const m = useMeasures.getState().list.find((x) => x.id === id); if (!m) throw new Error("This measure isn't on the workspace's list any more."); return m; };
const usedHere = (): UsedMeasure[] => useApp.getState().history.present.brief.measures ?? [];

/** Defines a measure, or with `id` changes one. `warned`: the Data Products the person was told use it. */
export async function defineMeasure(given: MeasureSpec, id?: string, warned: string[] = []) {
  const spec = readMeasure(given), { profile } = useApp.getState();
  for (const p of [spec.formula.top, spec.formula.per]) {
    const c = p?.where && profile?.columns.find((x) => x.name === p.where!.column);
    // Its values would be kept with the measure, for everyone in the workspace.
    if (c && mayIdentify(c)) throw new Error(`“${c.name}” may say who someone is, so its values can't be part of a shared measure. Choose another column.`);
  }
  try {
    if (id) await stores().metadata.updateMeasure(asked(), here(), { id, revision: inList(id).revision }, spec, warned);
    else ({ id } = await stores().metadata.addMeasure(asked(), here(), spec));
  } finally { await loadMeasures(); }
  return { id };
}
export async function deleteMeasure(id: string, warned: string[] = []) {
  try { await stores().metadata.removeMeasure(asked(), here(), { id, revision: inList(id).revision }, warned); } finally { await loadMeasures(); }
}

const editable = () => { if (useApp.getState().product?.kind === 'published') throw new Error("A published version doesn't change. Start the next version first."); };
/** Takes a shared measure into the dashboard that is open, or the newer one in place of the one it has. */
export async function takeMeasure(id: string) {
  editable();
  const { usedBy: _u, by: _b, at: _a, ...m } = inList(id), now = usedHere(), { profile } = useApp.getState();
  const problem = profile ? measureProblem(m, profile.columns) : 'Open some data first.';
  if (problem) throw new Error(problem);
  if (!now.some((x) => x.id === id) && now.length >= MAX_MEASURES_USED) throw new Error(`A dashboard uses up to ${MAX_MEASURES_USED} shared measures.`);
  dispatch({ type: 'measures', measures: now.some((x) => x.id === id) ? now.map((x) => (x.id === id ? m : x)) : [...now, m], by: 'user' });
  await refresh();
}
/** What on the dashboard can't be shown without it. */
function shownBy(id: string): string[] {
  const s = useApp.getState(), names = (spec: unknown) => JSON.stringify(spec).includes(`"measure":${JSON.stringify(id)}`);
  return [
    ...tiles().filter((t) => { try { return names(tileSpec(t)); } catch { return names(t.patch); } }).map((t) => t.patch.title || 'a chart'),
    ...s.reviewed.filter((q) => names(q.chart)).map((q) => q.title),
  ];
}
export async function dropMeasure(id: string) {
  editable();
  const by = shownBy(id);
  if (by.length) throw new Error(`It is used by ${by.slice(0, 3).map((t) => `“${t}”`).join(', ')}${by.length > 3 ? ` and ${by.length - 3} more` : ''}. Change or remove that first.`);
  dispatch({ type: 'measures', measures: usedHere().filter((m) => m.id !== id), by: 'user' });
  await refresh();
}

/** What it comes to on the data that is open, to look at while it is written. It is never kept. */
export async function tryMeasure(given: MeasureSpec): Promise<number | null> {
  const spec = readMeasure(given), { profile } = useApp.getState(), problem = measureProblem(spec, profile?.columns ?? []);
  if (problem) throw new Error(problem);
  const [r] = await query(`SELECT ${measureSql(spec)} AS v FROM ${quoteIdent(pack().viewName)}`, `Measure: ${spec.name}`);
  return r?.v == null ? null : Number(r.v);
}
