// Keeps the address in step with the dashboard's filters, and applies the ones an address brings (core/filterLink.ts).
// Filters on a column that may say who someone is, or that holds IDs, stay out of the address.
import { create } from 'zustand';
import { filterColumn, type Filter } from '../core/filter';
import { forAddress, linkHash, readFilters, splitHash } from '../core/filterLink';
import { personalIn } from '../core/personal';
import { productIdIn, shareIdIn } from '../core/share';
import { run } from '../tools';
import { brief, fieldTypes, inOneStep, note, useApp, type State } from './store';

/** How many filters in force the address doesn't hold, for the page to say. */
export const useFilterLink = create<{ leftOut: number }>(() => ({ leftOut: 0 }));

function isPrivate(s: State) {
  const personal = personalIn(s.profile?.columns ?? [], s.product?.at.metadata.datasets[0]?.columns);
  const fields = fieldTypes();
  return (f: Filter) => {
    try {
      const column = filterColumn(f, brief());
      return personal.has(column) || fields[column]?.type === 'id';
    } catch {
      return true;
    }
  };
}

/** Whether what an address opens is open, so that its filters have something to narrow. */
function isOpen(s: State, hash: string): boolean {
  if (s.phase !== 'ready' || !s.built || s.choosing) return false;
  if (productIdIn(hash)) return s.product?.kind === 'published';
  return shareIdIn(hash) ? !!s.openedShare : true;
}

async function apply(filters: Filter[]) {
  let missed = 0;
  await inOneStep(async () => {
    if (useApp.getState().history.present.layout.filters?.length) await run('filter.clear', { on: 'dashboard' });
    for (const f of filters) {
      const { role, field, keep, drop, min, max, ...rest } = f as Filter & { role?: string; field?: string };
      const r = await run('filter.set', {
        on: 'dashboard', column: (role ?? field)!, ...rest,
        ...(keep ? { keep: keep.map(String) } : {}), ...(drop ? { drop: drop.map(String) } : {}),
        ...(min !== undefined ? { min: String(min) } : {}), ...(max !== undefined ? { max: String(max) } : {}),
      } as never);
      if (!r.ok) missed++;
    }
  });
  if (missed) note(`${missed === 1 ? 'One filter' : `${missed} filters`} in the link ${missed === 1 ? "doesn't" : "don't"} fit this data, so the view is wider than the link's.`);
}

export function startFilterLink(): () => void {
  /** The filters the address brought, until there is a dashboard to put them on. */
  let pending = readFilters(location.hash), from = splitHash(location.hash).opens;
  let applying = false;
  /** Whether the address has said something about filters, so that clearing them is said too. */
  let stated = pending !== null, data: unknown = null;

  const sync = () => {
    const s = useApp.getState();
    if (applying) return;
    if (pending) {
      if (!isOpen(s, from)) return;
      const filters = pending;
      pending = null;
      applying = true;
      data = s.profile;
      return void apply(filters).finally(() => { applying = false; sync(); });
    }
    if (s.phase !== 'ready' || !s.built) return;
    if (data !== s.profile) { if (data) stated = false; data = s.profile; }
    const { filters, leftOut } = forAddress(s.history.present.layout.filters ?? [], isPrivate(s));
    if (filters.length) stated = true;
    if (useFilterLink.getState().leftOut !== leftOut) useFilterLink.setState({ leftOut });
    const hash = linkHash(splitHash(location.hash).opens, stated ? filters : null);
    if (hash !== location.hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
  };

  // A link pasted into a tab that already has the app.
  const onHash = () => {
    pending = readFilters(location.hash);
    from = splitHash(location.hash).opens;
    if (pending) stated = true;
    sync();
  };
  window.addEventListener('hashchange', onHash);
  const stop = useApp.subscribe(sync);
  sync();
  return () => { window.removeEventListener('hashchange', onHash); stop(); };
}
