// The dashboard as Brief shows it: a page for reading. Filters in one line, the charts under them, what ran folded at
// the end, and one line on how far to trust it. Changing the dashboard happens in Explore.
import { useState } from 'react';
import { useApp } from '../app/store';
import { assumedWords } from '../core/brief';
import { dataThrough } from '../core/freshness';
import type { ShownTakeaway } from '../core/takeaway';
import { roleIn, seesBuild, useWorkspace } from '../app/person';
import { run } from '../tools';
import { COMPUTED } from './Blocks';
import { dashboardFilter } from './Charts';
import { cx, useDismiss } from './primitives';
import { ExpiredNotice } from './Expiry';
import { TrustLine, useTrust, VerifiedBy } from './Trust';
import { int } from './format';

/** @guide start 34 Read the dashboard
 * [[Brief]] is for reading and for showing others: the same dashboard in larger type, with what each chart says beside a rule under its title, where someone wrote it. The [filters](filters) are in one line over the charts. Clicking or dragging on a chart narrows the others too, and your next question is then about just those rows.
 *
 * [[What's running]] at the bottom shows how many rows were kept, and each chart's query and time. To move, edit or add charts, go to **Explore**.
 */

/** A file's name as a title: "store_sales.csv" is "Store sales". */
const nameOfFile = (file: string) => { const s = file.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[_-]+/g, ' ').trim(); return s ? s[0].toUpperCase() + s.slice(1) : 'Dashboard'; };

/** What the page is called and what to remember, in the words someone gave it. Without any, the data's own name. */
export function ReadingTitle({ takeaway }: { /** As it reads now (ui/takeaways.ts). */ takeaway?: ShownTakeaway }) {
  const header = useApp((s) => s.history.present.layout.header);
  const fileName = useApp((s) => s.fileName), trust = useTrust();
  return (
    <header className="max-w-[900px]">
      <h1 data-title className="text-balance font-semibold tracking-[-0.025em]">{header?.title || nameOfFile(fileName)}</h1>
      {takeaway && <p data-lead className="mt-2 text-pretty text-ink-2">{takeaway.text}{takeaway.suggested && <SuggestedMark computed={takeaway.computed} />}</p>}
      <VerifiedBy trust={trust} />
      <ExpiredNotice />
    </header>
  );
}
export const SuggestedMark = ({ computed }: { computed?: boolean }) => <span className="ml-1.5 rounded bg-wash px-1.5 py-px text-[11px] font-medium text-ink-2" title={computed ? COMPUTED : 'An AI wrote this, and nobody has accepted it yet.'}>Suggested</span>;

/**
 * At the end of the page: how far to trust it, and what is selected. "Draft" stays whatever else it says. In the flow,
 * not stuck to the bottom: it would make a second bar against the ask box and the answers.
 */
export function ReadingFoot({ assumed, failed, selection }: { assumed: { label: string; value: string }[]; failed: number; selection: { rows: number; all: number; words: string } | null }) {
  const brief = useApp((s) => s.history.present.brief);
  const profile = useApp((s) => s.profile);
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const through = dataThrough(brief, profile), trust = useTrust(), line = <TrustLine trust={trust} through={through} up />;
  const build = useWorkspace((s) => seesBuild(roleIn(s))), failedWords = `${failed} ${failed === 1 ? 'check' : 'checks'} failed`;
  const link = 'cursor-pointer underline decoration-edge underline-offset-2 hover:text-ink';
  return (
    <footer data-reading-foot className="mt-auto flex min-h-9 items-center border-t border-line py-2">
      <div ref={box} className="relative min-w-0 text-[12px] text-muted" role="status">
        {selection ? (
          <p className="text-ink-2">{line} · <b className="font-medium tabular-nums text-ink">{int(selection.rows)}</b> of {int(selection.all)} rows · {selection.words} · <button aria-label="Clear the selection" className={link} onClick={() => dashboardFilter.reset()}>Clear</button></p>
        ) : (
          <p>
            {line}
            {assumed.length > 0 && <> · <button aria-expanded={open} className={link} onClick={() => setOpen(!open)}>{assumedWords(assumed.length)}</button></>}
            {failed > 0 && <> · {build ? <button className={cx(link, 'text-bad')} onClick={() => void run('layout.openPanel', { panel: 'summary' })}>{failedWords}</button> : <span className="text-bad">{failedWords}</span>}</>}
            {through && trust.kind !== 'verified' && <> · Data through {through}</>}
          </p>
        )}
        {open && <ul className="menu absolute bottom-8 left-0 max-h-72 w-80 space-y-1.5 overflow-y-auto p-3 text-[12px] text-ink-2">{assumed.map((f) => <li key={f.label}>{f.label}: <span className="text-ink">{f.value}</span></li>)}</ul>}
      </div>
    </footer>
  );
}
