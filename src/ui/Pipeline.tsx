// Build's Pipeline & Sources: how the open data is made, on one screen. The strip on top is the overview; how the tables
// match, the rows, the columns, the steps and the SQL under it are all about the place picked there.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lookupAt, settle, type FlowNode, type Spot } from '../core/flow';
import { addedWords, fixesFor, matchedWords, PREVIEW_ROWS, verdictOf } from '../core/inspect';
import { mayRepair, columnsNow } from '../app/repair';
import type { Stage } from '../core/pipeline';
import { formatSql } from '../core/sqlFormat';
import { isBehind, loadDatasets, recipeNow, replaceSource, useSources, whyAlone } from '../app/sources';
import type { Look } from '../app/preflight';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { roleIn, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { look, selectAt, useBench, useCounts, useGold, useJoins, usePreview, useSpot, type Bench, type ColumnLook, type Preview } from '../app/workbench';
import { run } from '../tools';
import { PipelineSql, Registry } from './Datasets';
import { Fold } from './Fold';
import { cell, int, pct } from './format';
import { PiiBadge } from './Personal';
import { Button, cx } from './primitives';
import { PostSteps, SourceSteps } from './Steps';
import { SqlExplorer } from './SqlExplorer';
import { Problem, useAct } from './Welcome';

const Part = ({ label, right, children, className }: { label: string; right?: ReactNode; children: ReactNode; className?: string }) => (
  <section aria-label={label} className={cx('border-b border-line py-4', className)}>
    <header className="mb-2 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1"><h2 className="flex-1 text-[13px] font-semibold">{label}</h2>{right}</header>
    {children}
  </section>
);

export function PipelinePanel() {
  const bench = useBench(), alone = useApp((s) => whyAlone(s)), { busy, error, list } = useSources(), panel = useApp((s) => s.panel), sql = useRef<HTMLDivElement>(null), team = useWorkspace((s) => s.current?.id);
  useWorkspace(roleIn);
  useEffect(() => { void loadDatasets(); }, [team]);
  // "Open in SQL" anywhere in the app leads here.
  useEffect(() => { if (panel === 'sql') sql.current?.scrollIntoView({ block: 'start' }); }, [panel]);
  return (
    <div>
      {bench ? <Workbench bench={bench} /> : <p className="border-b border-line py-4 text-[13px] text-ink-2">{alone ?? 'Open some data to see how it is made.'}</p>}
      {error && <Problem>{error}</Problem>}
      <p role="status" className={busy ? 'pt-3 text-[12px] text-muted' : 'sr-only'}>{busy}</p>
      <div ref={sql}><Fold key={panel === 'sql' ? 'sql' : 'own'} label="SQL explorer" says="Your own queries, read-only" at={panel === 'sql'}><SqlExplorer /></Fold></div>
      <Fold label="Curated datasets" says={list.length ? `${list.length} in the workspace` : undefined}><Registry /></Fold>
    </div>
  );
}

function Workbench({ bench: b }: { bench: Bench }) {
  const spot = useSpot((s) => s.spot), counts = useCounts(b), { got: joins, looking: joining } = useJoins(b), at = settle(b.flow, spot), { got: preview, looking } = usePreview(b, spot), columns = selectAt(b, spot)?.columns ?? [];
  const product = useApp((s) => s.product), draft = useApp((s) => !!s.repair), busy = useSources((s) => !!s.busy), behind = useApp((s) => isBehind(s)), source = b.sources.find((x) => x.id === at.source), gold = useGold(), repairs = mayRepair(product);
  const { busy: opening, error, act } = useAct();
  const stageOf = (id: string) => b.flow.stages.find((x) => x.id === id), after = (id: string) => { const x = stageOf(id); return x ? { rowsIn: counts[x.reads[0]], rowsOut: counts[x.table] } : {}; };
  const mine = !product || draft, several = b.flow.raw.length > 1;
  return (
    <>
      <Part label="How this data is made" right={<>
        {!b.made && !b.problem && <span data-pending className="rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn">Not on the dashboard yet</span>}
        {repairs && !draft && <Button size="sm" variant="primary" disabled={opening || busy} onClick={() => void act(() => run('product.repair', {}))}>{opening ? 'Opening its sources…' : 'Edit its data here'}</Button>}
        {mine && <Button size="sm" disabled={busy} onClick={() => useSources.setState({ open: true, error: '', stopped: null })}>{several ? 'Combine…' : 'Add a source…'}</Button>}
      </>}>
        <FlowStrip bench={b} at={at} counts={counts} />
        {b.problem && <p className="mt-2 text-[12px] text-warn">They don't make one table yet. {b.problem}</p>}
        {behind && !b.problem && <p className="mt-2 text-[12px] text-warn">A source changed since. Combine again to have it on the dashboard.</p>}
        {!b.runs && <p className="mt-2 text-[12px] text-muted">{product ? 'Its sources stay with who made it: here are the steps, and the rows they led to.' : "The files this was combined from aren't kept in this browser: here are the steps, and the rows they led to."}</p>}
        {repairs && !draft && <p className="mt-2 text-[12px] text-muted">Change its sources, their cleaning and which columns are in it, right in this draft. Nothing changes for others until you save it.</p>}
        {error && <Problem>{error}</Problem>}
      </Part>
      {b.flow.lookups.length > 0 && <Joins bench={b} at={at} joins={joins} looking={joining} />}
      <Rows preview={preview} looking={looking} at={at} bench={b} marked={new Set(columns.filter((c) => c.personal).map((c) => c.name))} />
      <div className="grid border-b border-line lg:grid-cols-2 lg:divide-x lg:divide-line">
        <section aria-label="Steps" className="min-w-0 py-4 lg:pr-6">
          {at.layer === 'gold' || !source ? <>
            <PostSteps stages={b.flow.gold.steps} columns={b.flow.gold.steps.at(-1)?.columns ?? b.flow.silver.find((x) => x.source === b.flow.pipeline.gold.from)?.steps.at(-1)?.columns ?? columns} after={after} at={at.step} onLook={(step) => look({ layer: 'gold', source: '', step })} />
            {draft && <DraftColumns />}
          </> : mine ? <SourceSteps source={source} after={after} at={at.step} onLook={(step) => look({ layer: 'silver', source: source.id, step })}>{draft && <Replace id={source.id} name={source.name} />}</SourceSteps>
            : <p className="text-[12px] text-muted">Only read here. {product?.kind === 'published' ? 'A published version never changes.' : 'Who made the draft can change its data once it is sent back.'}</p>}
        </section>
        <section aria-label="SQL" className="min-w-0 py-4 max-lg:border-t max-lg:border-line lg:pl-6"><Sql text={selectAt(b, spot)?.sql ?? null} stage={at.step ? stageOf(at.step) : undefined} /></section>
      </div>
      {(b.runs || gold?.pipeline) && b.flow.stages.length > 0 && <Fold label="Where each column is from" says={`${b.flow.gold.steps.at(-1)?.columns.length ?? columns.length} columns`}><PipelineSql pipeline={b.flow.pipeline} /></Fold>}
    </>
  );
}

// ---------- The strip ----------

const LAYERS = { raw: 'Sources', silver: 'Silver', gold: 'Gold' } as const;
export function FlowStrip({ bench: { flow, runs }, at, counts }: { bench: Pick<Bench, 'flow' | 'runs'>; at: Pick<Spot, 'layer' | 'source'>; counts: Record<string, number> }) {
  const place = (x: FlowNode) => {
    const on = at.layer === x.layer && at.source === x.source, rows = counts[x.table], says = x.layer === 'raw' ? '' : x.steps.length ? `${x.steps.length} ${x.steps.length === 1 ? 'step' : 'steps'}` : 'As read';
    return (
      <button key={`${x.layer} ${x.source}`} data-node={`${x.layer} ${x.source}`} aria-pressed={on} disabled={!runs && x.layer !== 'gold'} onClick={() => look({ layer: x.layer, source: x.source })}
        className={cx('flex min-h-11 w-full cursor-pointer flex-col justify-center rounded-lg border px-3 py-1.5 text-left transition-colors duration-[120ms] disabled:cursor-default', on ? 'border-select bg-accent-soft' : 'border-line hover:border-edge', !x.used && 'border-dashed opacity-70')}>
        <span className="block w-full truncate text-[13px] font-medium text-ink" title={x.name}>{x.name}</span>
        <span className="block text-[12px] tabular-nums text-muted">{[rows === undefined ? '' : `${int(rows)} rows`, says, x.used ? '' : 'not used'].filter(Boolean).join(' · ') || ' '}</span>
      </button>
    );
  };
  const arrow = <span aria-hidden className="flex items-center justify-center text-[13px] text-muted max-md:rotate-90 md:pt-5">→</span>;
  const column = (layer: keyof typeof LAYERS, nodes: FlowNode[]) => <div role="group" aria-label={LAYERS[layer]} className="min-w-0"><p className="mb-1 text-[12px] text-muted">{LAYERS[layer]}</p><div className="space-y-1.5">{nodes.map(place)}</div></div>;
  return <div data-flow className="grid gap-2 md:grid-cols-[1fr_24px_1fr_24px_1fr]">{column('raw', flow.raw)}{arrow}{column('silver', flow.silver)}{arrow}{column('gold', [flow.gold])}</div>;
}

// ---------- How the tables match ----------

export function Joins({ bench: b, at, joins, looking }: { bench: Bench; at: Spot; joins: Record<string, Look>; looking: boolean }) {
  const { flow, runs, sources } = b, only = lookupAt(flow, at), shown = only ? [only] : flow.lookups, nameOf = (table: string) => [...flow.silver, ...flow.raw].find((x) => x.table === table)?.name ?? 'the rows so far';
  const recipe = recipeNow(sources), busy = useSources((s) => !!s.busy), mine = !useApp((s) => s.product) || useApp((s) => !!s.repair);
  const useOf = (id: string) => { const to = flow.pipeline.gold.steps.find((s) => s.id === id && s.op === 'lookup'); return to && to.op === 'lookup' ? recipe.uses.find((u) => u.source === to.to) : undefined; };
  const fix = async (f: ReturnType<typeof fixesFor>[number]) => { for (const x of f.steps) if (!(await run('source.addStep', x)).ok) return; };
  return (
    <Part label="Join diagnostics" right={only && flow.lookups.length > 1 ? <Button size="sm" variant="ghost" onClick={() => look({ layer: 'gold', source: '' })}>All {flow.lookups.length} lookups</Button> : undefined}>
      <ul className="divide-y divide-line">{shown.map((x) => {
        const l = x.lookup!, seen = joins[x.id], m = seen?.match, v = m && verdictOf(m), on = (which: 'unmatched' | 'repeated') => at.trouble?.lookup === x.id && at.trouble.which === which;
        const filter = (which: 'unmatched' | 'repeated', label: string, n: number) => <button aria-pressed={on(which)} disabled={!n} onClick={() => look(on(which) ? { layer: 'gold', source: '', step: x.id } : { layer: at.layer, source: at.source, ...(at.step ? { step: at.step } : {}), trouble: { lookup: x.id, which } })} className={cx('inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[12px] tabular-nums disabled:cursor-default disabled:opacity-50', on(which) ? 'border-select bg-accent-soft font-medium text-accent' : 'border-line text-ink-2 hover:border-edge')}>{label} <span className={cx(!!n && !on(which) && 'text-warn')}>{int(n)}</span></button>;
        const use = useOf(x.id), fixes = m && use ? fixesFor(sources, recipe, use, m) : [];
        return (
          <li key={x.id} data-join={x.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-2.5 text-[13px]">
            <span className="min-w-52 flex-1"><span className="block font-medium">{nameOf(l.right)}</span><span className="block break-words font-mono text-[12px] text-muted">{l.on.map((o) => `${o.left} = ${o.right}`).join(', ')}</span></span>
            {m && v ? <>
              <Figure label="Rows" says={v.added ? addedWords(m) : `${int(m.total)} → ${int(v.after)}`} warn={v.after !== m.total} />
              <span className="w-44"><span className="flex items-baseline justify-between gap-2 text-[12px] text-muted">Matched <b className={cx('text-[13px] font-medium tabular-nums', m.matched === m.rows ? 'text-ink' : 'text-warn')}>{matchedWords(m)}</b></span><span aria-hidden className="mt-1 block h-1.5 overflow-hidden rounded-full bg-wash"><span className="block h-full rounded-full bg-ink" style={{ width: `${v.pct}%` }} /></span></span>
              <Figure label="Each key is there" says={v.repeated ? `up to ${int(m.most)} times` : 'once'} warn={!!v.repeated} title={`${int(m.keys)} keys: ${int(m.keys - v.repeated)} once, ${int(m.twice)} twice, ${int(m.more)} more often`} />
              <span role="group" aria-label={`Rows of ${nameOf(l.right)} worth a look`} className="flex gap-1.5">{filter('unmatched', 'No match', v.unmatched)}{filter('repeated', 'Repeated keys', v.repeated)}</span>
              {!!v.repeated && <p data-fan-out className="w-full text-[12px] text-warn">{int(v.repeated)} {v.repeated === 1 ? 'key is' : 'keys are'} in {nameOf(l.right)} more than once, so {addedWords(m)}.{seen?.repeated?.length ? ` For example: ${seen.repeated.join(', ')}.` : ''} Combining is refused until each is there once.</p>}
              {mine && fixes.map((f) => <div key={f.id} className="flex w-full items-start gap-2"><button type="button" data-fix={f.id} disabled={busy} onClick={() => void fix(f)} className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full border border-edge px-2.5 text-[12px] font-medium text-ink hover:bg-wash disabled:cursor-not-allowed disabled:opacity-50">{f.label}</button><span className="pt-0.5 text-[12px] text-ink-2">{f.why}.</span></div>)}
            </> : <span className="text-[12px] text-muted">{!runs ? 'Each key was there once: a repeated one stops combining. The match is counted where its sources are open.' : looking ? 'Counting the match…' : "The match couldn't be counted."}</span>}
          </li>
        );
      })}</ul>
    </Part>
  );
}
const Figure = ({ label, says, warn, title }: { label: string; says: string; warn: boolean; title?: string }) => <span title={title}><span className="block text-[12px] text-muted">{label}</span><span className={cx('block font-medium tabular-nums', warn && 'text-warn')}>{says}</span></span>;

// ---------- The rows and the columns ----------

const ROW = 28, SEEN = 12;
/** Only the rows in sight are drawn, so a thousand of them scroll as one. */
function Grid({ preview: p, focus, onFocus }: { preview: Preview; focus: string | null; onFocus: (c: string) => void }) {
  const [top, setTop] = useState(0), box = useRef<HTMLDivElement>(null), first = Math.max(0, Math.floor(top / ROW) - 4), shown = p.rows.slice(first, first + SEEN + 10);
  useEffect(() => { if (box.current) box.current.scrollTop = 0; setTop(0); }, [p]);
  useEffect(() => { if (focus) box.current?.querySelector(`th[data-column=${JSON.stringify(focus)}]`)?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [focus]);
  const isNumber = (c: ColumnLook) => /INT|DOUBLE|FLOAT|DECIMAL/.test(c.type);
  return (
    <div ref={box} tabIndex={0} role="region" aria-label="Rows of this step" onScroll={(e) => setTop(e.currentTarget.scrollTop)} style={{ height: ROW * (SEEN + 1) + 10 }} className="overflow-auto rounded-lg border border-line focus-visible:outline-2 focus-visible:outline-select">
      <table className="min-w-full border-separate border-spacing-0 text-[12px] tabular-nums">
        <thead><tr style={{ height: ROW }}>{p.columns.map((c) => <th key={c.name} data-column={c.name} scope="col" className={cx('sticky top-0 z-[1] whitespace-nowrap border-b border-line bg-faint px-2.5 font-mono font-medium', focus === c.name ? 'text-accent' : 'text-ink-2', isNumber(c) ? 'text-right' : 'text-left')}><button className="cursor-pointer" onClick={() => onFocus(c.name)}>{c.name}</button></th>)}</tr></thead>
        <tbody>
          {first > 0 && <tr aria-hidden style={{ height: first * ROW }}><td colSpan={p.columns.length} /></tr>}
          {shown.map((r, i) => <tr key={first + i} style={{ height: ROW }}>{p.columns.map((c) => { const v = r[c.name], words = v instanceof Date ? v.toISOString().slice(0, 10) : cell(typeof v === 'bigint' ? Number(v) : v); return <td key={c.name} title={words.length > 32 ? words : undefined} className={cx('max-w-60 truncate whitespace-nowrap border-b border-line px-2.5', isNumber(c) && 'text-right', v == null && 'text-hint', focus === c.name && 'bg-accent-soft')}>{words}</td>; })}</tr>)}
          {first + shown.length < p.rows.length && <tr aria-hidden style={{ height: (p.rows.length - first - shown.length) * ROW }}><td colSpan={p.columns.length} /></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Rows({ preview: p, looking, at, bench, marked }: { preview: Preview | null; looking: boolean; at: ReturnType<typeof settle>; bench: Bench; marked: Set<string> }) {
  const [focus, setFocus] = useState<string | null>(null), step = at.step && bench.flow.stages.find((x) => x.id === at.step), trouble = at.trouble;
  const of = trouble ? (trouble.which === 'unmatched' ? 'Rows that found no match' : 'Rows whose key is there again') : `${at.layer === 'gold' ? 'Gold' : at.node.name}${step ? `, after “${step.says}”` : at.layer === 'silver' ? ', cleaned' : at.layer === 'raw' ? ', as read' : ''}`;
  return (
    <Part label="Preview" right={<p role="status" className="min-w-0 truncate text-[12px] tabular-nums text-muted">{of}{p && !p.problem && ` · ${p.total > PREVIEW_ROWS ? `first ${int(PREVIEW_ROWS)} of ${int(p.total)}` : int(p.total)} rows`}{looking && ' · looking…'}</p>}>
      {!p ? <p className="text-[12px] text-muted">{looking ? 'Reading the rows…' : "The rows of this place aren't open here."}</p> : p.problem ? <Problem>{p.problem}</Problem> : (
        <div aria-busy={looking} className={cx('grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]', looking && 'opacity-60')}>
          {p.rows.length ? <Grid preview={p} focus={focus} onFocus={setFocus} /> : <p className="flex h-24 items-center justify-center rounded-lg border border-line text-[13px] text-muted">No rows</p>}
          <ColumnExplorer columns={p.columns} exact={p.exact} marked={marked} focus={focus} onFocus={setFocus} />
        </div>
      )}
    </Part>
  );
}

/** Every column of the place, over all its rows: how much is missing, how many different values, and how they are spread. */
export function ColumnExplorer({ columns, exact, marked, focus, onFocus }: { columns: ColumnLook[]; exact: boolean; marked: ReadonlySet<string>; focus: string | null; onFocus: (c: string) => void }) {
  return (
    <aside aria-label="Column explorer" className="max-h-[374px] overflow-y-auto rounded-lg border border-line">
      <ul className="divide-y divide-line">{columns.map((c) => {
        const most = Math.max(1, ...c.bars.map((x) => x.n));
        return (
          <li key={c.name}><button aria-pressed={focus === c.name} onClick={() => onFocus(c.name)} className={cx('flex w-full cursor-pointer items-center gap-3 px-3 py-1.5 text-left hover:bg-wash', focus === c.name && 'bg-accent-soft')}>
            <span className="min-w-0 flex-1"><span className="flex items-center"><span className="truncate font-mono text-[12px] text-ink" title={`${c.name}, ${c.type}`}>{c.name}</span>{marked.has(c.name) && <PiiBadge why="about one person" />}</span>
              <span className="block truncate text-[11px] tabular-nums text-muted"><span className={cx(c.missing > 0 && 'text-warn')}>{c.missing > 0 && c.missing < 0.1 ? '<0.1%' : pct(c.missing, c.missing ? 1 : 0)} null</span> · {exact ? '' : '~'}{int(c.distinct)} distinct</span></span>
            <span role="img" aria-label={c.bars.some((x) => x.label) ? `Most common: ${c.bars.slice(0, 3).map((x) => `${x.label} (${int(x.n)})`).join(', ')}` : 'How its values are spread'} title={c.bars.some((x) => x.label) ? c.bars.slice(0, 5).map((x) => `${x.label}: ${int(x.n)}`).join('\n') : undefined} className="flex h-6 w-[72px] shrink-0 items-end gap-px">{c.bars.map((x, i) => <span key={i} className="flex-1 rounded-t-[1px] bg-edge" style={{ height: x.n ? `${Math.max(8, (100 * x.n) / most)}%` : 0 }} />)}</span>
          </button></li>
        );
      })}</ul>
    </aside>
  );
}

function Sql({ text, stage }: { text: string | null; stage?: Stage }) {
  const [copied, setCopied] = useState(false), shown = useMemo(() => (text ? formatSql(text) : ''), [text]);
  return (
    <>
      <div className="flex min-h-7 items-center gap-3"><h3 className="min-w-0 flex-1 truncate text-[13px] font-medium">The SQL it runs{stage && <span className="font-normal text-muted"> · {stage.says}</span>}</h3>{shown && <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(shown).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? 'Copied' : 'Copy'}</Button>}</div>
      {shown ? <pre data-sql className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-wash px-3 py-2.5 font-mono text-[12px] leading-relaxed text-ink-2">{shown}</pre> : <p className="mt-2 text-[12px] text-muted">Pick Gold to see the statement of the rows that are open.</p>}
    </>
  );
}

// ---------- Putting the data of a draft right ----------

function Replace({ id, name }: { id: string; name: string }) {
  const picker = useRef<HTMLInputElement>(null), busy = useSources((s) => !!s.busy);
  return (
    <p className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[12px] text-ink-2">
      <input ref={picker} type="file" aria-label={`A corrected file for ${name}`} tabIndex={-1} accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => { const [file] = e.target.files ?? []; e.target.value = ''; if (file) void replaceSource(id, file).catch(() => {}); }} />
      <Button size="sm" disabled={busy} onClick={() => picker.current?.click()}>Replace the file…</Button>A corrected file with the same columns takes its place, and its steps stay.
    </p>
  );
}

/** Which columns are in the draft. One that may say who someone is comes back only when somebody says so twice. */
export function DraftColumns() {
  const s = useApp(), busy = useSources((x) => !!x.busy), columns = useMemo(() => columnsNow(s), [s.combined, s.repair, s.profile, s.history.present, s.reviewed]), [asking, setAsking] = useState<string | null>(null);
  if (!s.repair) return null;
  const out = columns.filter((c) => !c.in).map((c) => c.name), set = (name: string, on: boolean) => { setAsking(null); void run('product.leaveOut', { columns: on ? out.filter((n) => n !== name) : [...out, name] }); };
  return (
    <section aria-label="Columns in the draft" className="mt-4 border-t border-line pt-3">
      <h3 className="text-[13px] font-medium">Columns in the draft <span className="font-normal tabular-nums text-muted">· {columns.length - out.length} of {columns.length}</span></h3>
      <ul className="mt-1.5 max-h-64 overflow-y-auto">{columns.map((c) => (
        <li key={c.name} className="min-h-7 text-[12px]">
          <label title={c.in ? c.locked : undefined} className={cx('flex min-h-7 items-center gap-2', c.in && c.locked ? 'text-muted' : 'cursor-pointer')}><input type="checkbox" checked={c.in} disabled={busy || (c.in && !!c.locked)} onChange={(e) => (e.target.checked && c.personal ? setAsking(c.name) : set(c.name, e.target.checked))} className="accent-[var(--color-button)]" /><span className="font-mono">{c.name}</span>{c.personal && <PiiBadge why="about one person" />}{c.in && c.locked && <span className="min-w-0 truncate">{c.locked}</span>}</label>
          {asking === c.name && <span role="alert" className="flex flex-wrap items-center gap-2 pb-1.5 pl-6 text-warn">It may say who someone is, and everyone who reads this Data Product could see it. <Button size="sm" variant="danger" onClick={() => set(c.name, true)}>Include it</Button><Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Keep it out</Button></span>}
        </li>
      ))}</ul>
      {!!s.repair.gone.length && <p className="mt-1.5 text-[12px] text-muted">Also left out, and not in the open file: <span className="font-mono">{s.repair.gone.map((c) => c.name).join(', ')}</span></p>}
    </section>
  );
}
