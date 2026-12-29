// Brief before any data is open: what there is to read. Nobody meets an empty page: with nothing published, it says who
// can change that.
import { useState } from 'react';
import { loadProducts, useProducts } from '../app/products';
import { iMay, roleIn, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { isExpired } from '../core/expiry';
import { run } from '../tools';
import { expiredWords } from './Expiry';
import { Button } from './primitives';
import { day } from './Trust';
import { Problem, useAct } from './Welcome';

/** @guide products 50 Read what is published
 * [[Brief]] lists what your workspace has published. Open a dashboard to read it: under its title is who verified it, and its version.
 *
 * When the data you have open was published, [[Brief]] opens the published version, not your own copy. [[Close]] goes back to your own work.
 *
 * The questions beside it were checked by an Engineer, and need no model: click one for its answer. To ask your own, [connect a model](models). It only says what to look up, and DataPier works the number out from the published data.
 *
 * You can filter and zoom, or change charts in [[Explore]]: that stays on your screen, and nobody else sees it.
 */
export function BriefHome() {
  const { lines, loaded, problem } = useProducts(), team = useWorkspace((s) => s.current?.name);
  useWorkspace(roleIn);
  const [opening, setOpening] = useState('');
  const { busy, error, act } = useAct(), unopened = useApp((s) => s.error);
  const ready = lines.flatMap((l) => { const v = l.versions.find((x) => x.state === 'published'); return v ? [{ ...l, v }] : []; });
  return (
    <div className="mx-auto w-full max-w-[640px] px-6 py-12 max-sm:px-4">
      <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{ready.length || !loaded ? 'What do you want to read?' : 'Nothing is published yet'}</h1>
      <p className="mt-1 text-[13px] text-ink-2">{ready.length ? `Published in ${team}, each checked by the person named.` : loaded ? 'Dashboards appear here once an Engineer has checked and published them.' : 'Looking…'}</p>
      {problem && <><Problem>{problem}</Problem><Button className="mt-3" onClick={() => void loadProducts()}>Try again</Button></>}
      {(error || unopened) && <Problem>{error || unopened}</Problem>}
      {!!ready.length && (
        <ul className="card mt-6 divide-y divide-line overflow-hidden">
          {ready.map((l) => (
            <li key={l.id}><button disabled={busy} onClick={() => { setOpening(l.id); void act(() => run('product.open', { product: l.id })); }} className="flex min-h-16 w-full cursor-pointer items-center gap-4 px-4 py-3 text-left hover:bg-wash disabled:cursor-default">
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium">{l.title}</span><span className="block truncate text-[12px] text-muted">Verified by {l.v.publishedBy.name} · {day(l.v.publishedAt)}</span></span>
              {isExpired(l.expiresOn) && <span data-out-of-date title={expiredWords(l.expiresOn!)} className="shrink-0 rounded bg-bad-soft px-1.5 py-0.5 text-[12px] font-medium text-bad">Out of date</span>}
              <span className="shrink-0 text-[12px] text-muted">{busy && opening === l.id ? 'Opening…' : `v${l.v.version}`}</span>
            </button></li>
          ))}
        </ul>
      )}
      {loaded && <p className="mt-6 text-[13px] text-muted">{iMay('draft.create') ? 'To make one, open your data in Explore, then click Promote.' : 'You can also look at data of your own.'} <button className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => void run('layout.openWorkspace', { workspace: 'explore' })}>Go to Explore</button></p>}
    </div>
  );
}
