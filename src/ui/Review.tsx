// Build's first tab: is this data ready to stand behind? The verdict and what it rests on come first, then what publishing
// does to the headline numbers. Everything else is one line that says how it stands, and opens by itself when it needs a look.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp, usePack, useTiles } from '../app/store';
import { run } from '../tools';
import { assumedWords, isAssumed, optionLabel } from '../core/brief';
import { checksOf } from '../core/dataChecks';
import type { BriefField } from '../core/types';
import { isChecked, stateOf, useLast } from '../app/products';
import { blocking, flagsOf, type DefinitionState } from '../core/flags';
import { verdictOf } from '../core/inspect';
import { movedWords } from '../core/impactWords';
import { gatesOf, verdictWords, type Gate, type GateResult } from '../core/verdict';
import { useImpact, type Impact } from '../app/impact';
import { useContract } from '../app/contracts';
import { useFlagList } from '../app/governance';
import { loadDatasets } from '../app/sources';
import { look, useBench, useJoins, type Bench } from '../app/workbench';
import { RaiseFlag, ReaderQuestions, VersionFlags } from './Flags';
import { Fold } from './Fold';
import { formatKpi } from './Kpis';
import { openInSql } from './openInSql';
import { usePersonal } from './Personal';
import { ExpiryCard } from './Expiry';
import { DataContract } from './Contract';
import { SharedMeasures } from './SharedMeasures';
import { RowsKept, useSteps } from './RowsKept';
import { CheckIt, DraftChecks, useChecks } from './Checking';
import { Refreshed } from './Refresh';
import { Button, cx } from './primitives';

/** What a person should look at before anyone relies on the numbers: Checks that failed or warn, and charts the definitions don't cover. */
export function useFlags() {
  const checks = useApp((s) => s.checks);
  const brief = useApp((s) => s.history.present.brief);
  const profile = useApp((s) => s.profile);
  const pack = usePack();
  const tiles = useTiles();
  return useMemo(() => {
    const sqlOf = new Map(checksOf(pack, brief, profile).map((c) => [c.id, c.rows?.sql ?? c.sql]));
    return [
      ...(['failed', 'warning'] as const).flatMap((status) => checks.filter((c) => c.status === status).map((c) => ({ id: c.id, status, from: status === 'failed' ? 'Failed check' : 'Worth a look', label: c.label, detail: c.detail, examples: c.examples, sql: sqlOf.get(c.id) }))),
      ...tiles.flatMap((t) => (t.source.kind === 'sql' ? [{ id: t.id, status: null, examples: undefined, from: 'Outside the Brief', label: t.patch.title ?? 'SQL tile', detail: "The definitions don't cover this chart.", sql: t.source.sql }] : [])),
    ];
  }, [checks, tiles, pack, brief, profile]);
}

export const countFlags = (flags: ReturnType<typeof useFlags>) => ({ failed: flags.filter((f) => f.status === 'failed').length, warned: flags.filter((f) => f.status === 'warning').length });

/** @guide checks 5 Verdict and gates
 * [[Build]] opens on one question: is this ready to stand behind? Four gates answer it, and each leads to what it counted.
 *
 * - **Row funnel:** how many rows are in the file, after cleaning, and in the charts.
 * - **Join duplicates:** whether a key was there more than once in a table that was looked up, and how many rows found no match.
 * - **PII:** how many columns may say who someone is.
 * - **Blocking flags:** what keeps the version from being published. On your own dashboard, the checks that failed.
 *
 * Under them are the headline numbers. In a draft, each says how it moves from the version readers have now.
 *
 * The rest is one line each, such as **Data contract · 1 failing**. A line opens by itself when it needs a look.
 */
const MARK: Record<GateResult, { mark: string; tone: string; says: string }> = { pass: { mark: '✓', tone: 'text-good', says: 'Passed' }, look: { mark: '!', tone: 'text-warn', says: 'Worth a look' }, stop: { mark: '✕', tone: 'text-bad', says: 'Closed' }, waiting: { mark: '…', tone: 'text-muted', says: 'Counting' } };
export function VerdictStrip({ gates, onGate }: { gates: Gate[]; onGate: (id: Gate['id']) => void }) {
  const { result, words } = verdictWords(gates);
  return (
    <section aria-label="Verdict" data-verdict={result} className="border-b border-line pb-4 pt-4">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold"><span aria-hidden className={MARK[result].tone}>{MARK[result].mark}</span>{words}</h2>
      <ul className="mt-3 grid overflow-hidden rounded-lg border border-line sm:grid-cols-2 lg:grid-cols-4">
        {gates.map((g) => (
          <li key={g.id} className="-mb-px -mr-px border-b border-r border-line"><button data-gate={`${g.id} ${g.result}`} title={`Show what is behind it: ${g.label}`} onClick={() => onGate(g.id)} className="flex h-full w-full cursor-pointer items-start gap-2 px-3.5 py-2.5 text-left hover:bg-wash">
            <span aria-label={MARK[g.result].says} className={cx('w-3.5 shrink-0 text-[13px]', MARK[g.result].tone)}>{MARK[g.result].mark}</span>
            <span className="min-w-0"><span className="block text-[12px] text-muted">{g.label}</span><span className="block break-words text-[13px] font-medium tabular-nums">{g.says}</span></span>
          </button></li>
        ))}
      </ul>
    </section>
  );
}

/** What publishing does to the numbers people read first. */
export function ImpactStrip({ impact }: { impact: Impact | null }) {
  if (impact && !impact.numbers.length) return null;
  const { version, numbers, why } = impact ?? { version: null, numbers: [] }, gone = version !== null && !why;
  return (
    <section aria-label="Headline numbers" aria-busy={!impact} className="border-b border-line py-4">
      <header className="mb-2 flex flex-wrap items-baseline gap-x-3"><h2 className="text-[13px] font-semibold">Headline numbers</h2><p className="text-[12px] text-muted">{!impact ? 'Working them out…' : why ? `They can't be compared with version ${version}. ${why}` : gone ? `Beside version ${version}, which readers have now` : 'As the dashboard shows them'}</p></header>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">{numbers.map((k) => {
        const moved = gone ? movedWords(k.now, k.was, k.format === 'pct') : null;
        return (
          <div key={k.id} data-impact={k.id} className="min-w-0">
            <dt className="truncate text-[12px] text-muted" title={k.label}>{k.label}</dt>
            <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2 tabular-nums"><span className="text-[18px] font-semibold tracking-[-0.02em]">{formatKpi(k.now, k.format)}</span>
              {moved && <span data-moved title={k.was === undefined ? `Not in version ${version}` : `${formatKpi(k.was, k.format)} in version ${version}`} className={cx('text-[12px]', moved === 'Same' ? 'text-muted' : 'text-ink-2')}>{moved === 'Same' || moved === 'New' ? moved : <>{moved} <span className="text-muted">from {formatKpi(k.was, k.format)}</span></>}</span>}</dd>
          </div>
        );
      })}</dl>
    </section>
  );
}

const NO_JOINS = { lookups: 0, repeated: 0, unmatched: 0 };
/** How the open data was joined, told by whichever part of it can be counted here. A hook can't be left out, so it is a component. */
function Joined({ bench, children }: { bench: Bench; children: (joined: Parameters<typeof gatesOf>[0]['joins']) => ReactNode }) {
  const { got, looking } = useJoins(bench), all = bench.flow.lookups.map((x) => got[x.id]?.match), seen = all.filter((m) => !!m).map(verdictOf), sum = (of: 'repeated' | 'unmatched') => seen.reduce((n, v) => n + v[of], 0), known = seen.length === all.length;
  return children(bench.runs && looking && !known ? null : { lookups: all.length, repeated: sum('repeated'), unmatched: known ? sum('unmatched') : null });
}

export function ReviewPanel() {
  const checks = useApp((s) => s.checks);
  const profile = useApp((s) => s.profile);
  const brief = useApp((s) => s.history.present.brief);
  const flags = useFlags(), { flags: raised } = useFlagList(), { broken } = useContract(), { here: personal } = usePersonal();
  const checking = useChecks(), product = useApp((s) => s.product), last = useLast((s) => s.last), rows = useSteps(), impact = useImpact(), bench = useBench();
  const [opened, setOpened] = useState<Partial<Record<Gate['id'], boolean>>>({}), hold = (id: Gate['id']) => ({ open: opened[id], onOpen: (open: boolean) => setOpened((o) => ({ ...o, [id]: open })) });
  // The registry says how the data of a draft was made.
  useEffect(() => { void loadDatasets(); }, [product?.at.productId]);
  if (!profile) return null;
  const { failed, warned } = countFlags(flags);
  const passed = checks.filter((c) => c.status === 'passed');
  const fields = brief.order.map((id) => brief.fields[id]);
  const definitions = fields.filter((f) => f.kind !== 'role');
  const assumed = fields.filter((f) => isAssumed(f, isChecked(product, f.id) || stateOf(f, last) === 'unchanged')), columns = assumed.filter((f) => f.kind === 'role').length;
  const states = new Map(fields.map((f) => [f.id, stateOf(f, last)])), same = fields.filter((f) => f.value !== null && states.get(f.id) === 'unchanged').length;
  const waiting = checking ? fields.filter((f) => f.value !== null && states.get(f.id) !== 'unchanged' && !isChecked(product, f.id)).length : 0;
  // What is new or changed is asked about, so it comes first.
  const shown = [...definitions].sort((a, b) => Number(states.get(a.id) === 'unchanged') - Number(states.get(b.id) === 'unchanged'));
  const own = product ? flagsOf(raised, product.at.version).filter((f) => f.status === 'open') : [], blocks = product ? blocking(raised, product.at.version).length : 0;
  // A broken contract becomes a flag once the draft is submitted, and is counted before that too.
  const stops = !product ? failed : blocks + (product.kind === 'draft' && !product.at.submitted ? broken?.length ?? 0 : 0), open = own.length - blocks + (product ? failed : 0) + warned + flags.filter((f) => f.status === null).length;
  const go = (id: Gate['id']) => {
    if (id === 'personal') return void run('layout.openPanel', { panel: 'profile' });
    if (id === 'joins') { look({ layer: 'gold', source: '' }); return void run('layout.openPanel', { panel: 'datasets' }); }
    setOpened((o) => ({ ...o, [id]: true }));
    requestAnimationFrame(() => document.getElementById(id === 'rows' ? 'rows-kept' : 'flags')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const strip = (joins: Parameters<typeof gatesOf>[0]['joins']) => <VerdictStrip onGate={go} gates={gatesOf({ steps: rows.steps, joins, personal: personal.size, stops, open, product: !!product })} />;

  return (
    <div className="mx-auto max-w-[1120px]">
      {product?.kind === 'published' && <p data-read-only className="pt-3 text-[13px] text-ink-2">Version {product.at.version} is published, so nothing here can be changed. To correct it, click <b className="font-medium text-ink">Edit in a new version</b>.</p>}
      {bench ? <Joined bench={bench}>{strip}</Joined> : strip(NO_JOINS)}
      <ImpactStrip impact={impact} />
      <Refreshed />
      <Fold id="flags" label="Flags" {...hold('flags')} at={stops + open > 0} tone={stops || failed ? 'bad' : open ? 'warn' : undefined}
        says={!stops && !open ? (checks.length || product ? 'None' : 'Checks run when the dashboard is built') : [stops && `${stops} ${product ? 'blocking' : stops === 1 ? 'failed check' : 'failed checks'}`, open && `${open} to look at`].filter(Boolean).join(', ')}>
        {product && <div className="mb-3"><VersionFlags /></div>}
        {product && checks.length > 0 && <h3 className="mb-2 text-[12px] font-medium text-ink-2">Checks of the data{warned || failed ? <span className="font-normal text-muted"> · {failed ? `${failed} failed` : warnedWords(warned)}</span> : ''}</h3>}
        {!checks.length ? <p className="text-[12px] text-muted">Checks run when the dashboard is built.</p> : !flags.length && <p className="text-[12px] text-muted">Nothing to look at. Passing is not proof.</p>}
        {flags.length > 0 && (
          <ul className="space-y-2">
            {flags.map((f) => (
              <li key={f.id} className={cx('flex items-center gap-4 rounded-lg border border-l-4 border-line px-3 py-2 max-sm:flex-wrap max-sm:gap-y-1', f.status === 'failed' ? 'border-l-bad!' : 'border-l-warn!')}>
                <span className="w-40 shrink-0 text-[12px] text-muted max-sm:w-full">{f.from}</span>
                <p className="min-w-0 flex-1 text-[13px]">{f.label}{f.detail && <span className="block text-[12px] text-muted">{f.detail}</span>}{f.examples && <span data-examples className="block break-words text-[12px] text-ink-2">For example: {f.examples}</span>}</p>
                {f.sql && <Button size="sm" onClick={() => void openInSql(f.sql!)}>Open in SQL</Button>}
              </li>
            ))}
          </ul>
        )}
        {passed.length > 0 && <p data-passed className="mt-3 text-[12px] text-muted"><span className="text-good">✓</span> {passed.length} {passed.length === 1 ? 'check' : 'checks'} passed: {passed.map((c) => c.label).join(' · ')}</p>}
      </Fold>
      <Fold label="Definitions" at={waiting > 0} tone={waiting ? 'warn' : undefined}
        says={<>{waiting > 0 && `${waiting} to confirm · `}<span data-assumed>{assumed.length ? `${assumedWords(assumed.length)}${columns ? `, ${columns === assumed.length ? (columns === 1 ? '' : 'all ') : `${columns} of them `}${columns === 1 ? 'a column match' : 'column matches'}` : ''}` : 'Nothing is assumed'}</span>{last && product?.kind === 'draft' && <span data-same> · {same} the same as in version {last.version}</span>}</>}>
        <div className="[&>div:first-child]:border-t-0 [&>div:first-child]:pt-0">{shown.map((f) => <DefinitionRow key={f.id} field={f} />)}</div>
        <p className={cx('text-[12px] text-muted', definitions.length > 0 && 'border-t border-line pt-3')}>Which column each number uses is under <button className="cursor-pointer text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => void run('layout.openPanel', { panel: 'profile' })}>Schema & Governance</button>.</p>
      </Fold>
      <ReaderQuestions />
      <DraftChecks />
      <RowsKept {...rows} {...hold('rows')} />
      <DataContract />
      <SharedMeasures />
      <ExpiryCard />
    </div>
  );
}

export const warnedWords = (n: number) => `${n} ${n === 1 ? 'warning' : 'warnings'}`;

const STATE: Record<DefinitionState, (v: number) => string> = { new: () => 'New in this version', changed: (v) => `Changed since version ${v}`, unchanged: (v) => `The same as in version ${v}, where it was confirmed`, unconfirmed: (v) => `The same as in version ${v}, where nobody confirmed it` };
/** A definition or a column match: what it is, the choice, where the choice came from, and Confirm while it is only assumed. A checker is asked only about what is new or changed. In a published version it is only read. */
export function DefinitionRow({ field: f }: { field: BriefField }) {
  const checks = useChecks(), published = useApp((s) => s.product?.kind === 'published'), checked = useApp((s) => isChecked(s.product, f.id)), draft = useApp((s) => s.product?.kind === 'draft'), last = useLast((s) => s.last), state = draft ? stateOf(f, last) : null;
  const [flagging, setFlagging] = useState(false);
  const from = f.source === 'model' ? 'Model' : f.source === 'rule' ? 'Rule' : 'You';
  return (
    <div data-definition={state ?? undefined} className="flex flex-wrap items-start gap-3 border-t border-line py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[13px]">{f.label}</p>
        {published ? <p className="mt-0.5 py-0.5 text-[12px] text-muted">{f.value == null ? 'Not set' : optionLabel(f)}</p> : <select
          aria-label={f.label} value={f.value ?? ''} title={f.reason && f.status !== 'confirmed' ? `${from}: ${f.reason}` : optionLabel(f)}
          onChange={(e) => void run('brief.set', { field: f.id, value: e.target.value })}
          className="-ml-1 mt-0.5 max-w-full cursor-pointer truncate rounded border border-transparent [field-sizing:content] bg-transparent py-0.5 text-[12px] text-muted hover:border-line hover:text-ink"
        >
          {f.value == null && <option value="">Not set</option>}
          {f.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>}
        {state && last && f.value !== null && <p className={cx('mt-0.5 text-[12px]', state === 'changed' ? 'text-warn' : 'text-muted')}>{STATE[state](last.version)}</p>}
        {f.note && <p className="mt-1 text-[12px] text-warn">{f.note}</p>}
      </div>
      {published ? <span data-state className={cx('flex h-7 items-center text-[12px]', checked || f.status === 'confirmed' ? 'text-good' : 'text-muted')}>{checked ? '✓ Checked' : f.status === 'confirmed' ? '✓ Confirmed' : f.value == null ? 'Not set' : 'Assumed'}</span>
        : checks ? <span className="flex items-start gap-1.5">{f.value !== null && <>{state === 'unchanged' && !checked ? <span className="flex h-7 items-center text-[12px] text-good">✓ Confirmed</span> : <CheckIt kind="definition" item={f.id} label={f.label} />}{!flagging && <Button size="sm" variant="ghost" aria-label={`Flag ${f.label}`} onClick={() => setFlagging(true)}>Flag</Button>}</>}</span> : f.status === 'assumed' ? <Button size="sm" aria-label={`Confirm ${f.label}`} onClick={() => void run('brief.confirm', { field: f.id })}>Confirm</Button>
        : <span className={cx('flex h-7 items-center text-[12px]', f.status === 'confirmed' ? 'text-good' : 'text-muted')}>{f.status === 'confirmed' ? '✓ Confirmed' : 'Not set'}</span>}
      {flagging && <RaiseFlag about={f.id} onDone={() => setFlagging(false)} />}
    </div>
  );
}
