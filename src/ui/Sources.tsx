// Several sources in Explore: what is open, adding a file or a dataset of the workspace, and making one table of them.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { silverColumns, startFrom, taken, takenBy, takenWords, unionDiff, unionDiffWords, type Recipe, type Use } from '../core/combine';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { flowOf } from '../core/flow';
import { addedWords, fixesFor, matchedWords, verdictOf, type Fix } from '../core/inspect';
import { stepWarning, truncated, type BuildReport, type OpenSource } from '../core/pipeline';
import { LAYER_INFO, type Layer } from '../core/registry';
import { useMatches, useSampleKeys, useTroubleRows, type Look } from '../app/preflight';
import { addFiles, isBehind, loadDatasets, recipeNow, sourcesNow, usedNow, useSources, whyAlone } from '../app/sources';
import { useApp } from '../app/store';
import { run } from '../tools';
import { DatasetPicker } from './DatasetPicker';
import { Fold } from './Fold';
import { cell, int } from './format';
import { Icon } from './icons';
import { Button, cx } from './primitives';
import { field, linkMuted } from './startStyle';
import { day } from './Trust';
import { PostSteps } from './Steps';
import { Problem } from './Welcome';

const select = cx(field, 'cursor-pointer');
export const rowsOf = (x: Pick<OpenSource, 'rows' | 'pulled'>) => (x.pulled.totalRows ? `First ${int(x.rows)} of ${int(x.pulled.totalRows)} rows` : `${int(x.rows)} ${x.rows === 1 ? 'row' : 'rows'}`);
/** What is open, as sources: the same list until the data or its sources change. */
export function useOpenSources(): OpenSource[] {
  const sources = useApp((s) => s.sources), profile = useApp((s) => s.profile), fileName = useApp((s) => s.fileName), pulled = useApp((s) => s.pulled);
  return sourcesNow({ ...useApp.getState(), sources, profile, fileName, pulled });
}

export const LayerBadge = ({ layer }: { layer: Layer }) => (
  <span title={LAYER_INFO[layer].about} className="inline-flex h-5 shrink-0 items-center rounded border border-line px-1.5 text-[11px] font-medium text-ink-2">{LAYER_INFO[layer].label}</span>
);

/** On Explore's first line. It counts once there is more than one. */
export function SourcesButton({ className }: { className: string }) {
  const count = useApp((s) => s.sources.length), open = useSources((s) => s.open);
  return (
    <button onClick={() => useSources.setState((s) => ({ open: !s.open, error: '', stopped: null }))} aria-expanded={open} aria-label="Data sources" title="The data that is open. Add files or a dataset of your workspace, and combine them" className={className}>
      <Icon name="server" size={14} /><span className="max-sm:hidden">Data sources{count > 1 ? ` · ${count}` : ''}</span>
    </button>
  );
}

const close = () => useSources.setState({ open: false, error: '', stopped: null });
/** Beside the page, which stays as it is and can be used: charts and numbers are there while the sources are put together. Esc folds it. */
export function SourcesDrawer() {
  const open = useSources((s) => s.open), workspace = useApp((s) => s.workspace), buildHome = useApp((s) => s.buildHome), there = useApp((s) => s.phase !== 'empty' && !s.choosing && !s.settings && !s.focus);
  // Leaving Explore folds it, so it does not follow into Build or Brief. Combine… in Build can still open it.
  useEffect(() => { if ((workspace !== 'explore' || buildHome) && useSources.getState().open) useSources.setState({ open: false }); }, [workspace, buildHome]);
  return open && there ? <Drawer /> : null;
}

function Drawer() {
  const { busy, error, told } = useSources(), title = useRef<HTMLHeadingElement>(null);
  const sources = useOpenSources(), combined = useApp((s) => s.combined), alone = useApp((s) => whyAlone(s)), used = usedNow({ ...useApp.getState(), sources, combined });
  useEffect(() => { void loadDatasets(); title.current?.focus(); }, []);
  const lost = !!combined && !useApp.getState().sources.length;
  return (
    <aside aria-label="Data sources" onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close(); } }}
      className="flex w-[420px] shrink-0 flex-col border-l border-line bg-panel max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:max-w-full max-lg:shadow-xl max-sm:w-full">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pl-4 pr-2">
        <h2 ref={title} tabIndex={-1} className="flex-1 text-[13px] font-semibold outline-none">Data sources</h2>
        <button aria-label="Close data sources" title="Close (Esc)" onClick={close} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-wash hover:text-ink">✕</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <p className="text-[12px] text-muted">{alone ?? 'Files stay in this browser. The dashboard changes only when you combine them.'}</p>
        {!alone && <>
          <AddSource />
          <section aria-label="Open sources" className="mt-5">
            <h3 className="text-[13px] font-semibold">Open now</h3>
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {sources.map((x) => (
                <li key={x.id} data-source={x.id} className="flex min-h-11 items-center gap-3 py-2 text-[13px]">
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium" title={x.name}>{x.name}</span><span className={cx('block text-[12px] tabular-nums', x.pulled.totalRows ? 'text-warn' : 'text-muted')}>{rowsOf(x)} · {x.columns.length} columns{x.steps.length ? ` · ${x.steps.length} cleaning ${x.steps.length === 1 ? 'step' : 'steps'}` : ''}</span></span>
                  {used.includes(x.id) ? <span className="shrink-0 text-[12px] text-muted">On the dashboard</span>
                    : <span className="flex shrink-0 gap-1"><Button size="sm" variant="ghost" disabled={!!busy} aria-label={`Show ${x.name}`} onClick={() => void run('source.openAlone', { source: x.id })}>Show</Button><Button size="sm" variant="ghost" disabled={!!busy} aria-label={`Close ${x.name}`} onClick={() => void run('source.remove', { source: x.id })}>Close</Button></span>}
                </li>
              ))}
            </ul>
            {lost && <p className="mt-2 text-[12px] text-muted">The files this was combined from aren't kept in this browser. Add them again to combine them another way.</p>}
          </section>
          {!lost && (sources.length > 1 || sources.some((x) => x.steps.length) || combined) && <Combine sources={sources} />}
          {combined && !lost && <AfterJoin />}
        </>}
      </div>
      {(busy || error || told) && <footer className="shrink-0 border-t border-line px-4 py-3">{error ? <div className="[&>p]:mt-0"><Problem>{error}</Problem></div> : told ? <p role="status" className="text-[12px] text-warn">{told}</p> : <p role="status" className="text-[12px] text-muted">{busy}</p>}</footer>}
    </aside>
  );
}

/** The three places another source can come from, each one click away. */
export function AddSource() {
  const picker = useRef<HTMLInputElement>(null), [from, setFrom] = useState<'link' | 'workspace' | null>(null), [link, setLink] = useState('');
  const { busy, list, problem, choice } = useSources(), sources = useApp((s) => s.sources);
  const offered = list.filter((d) => !sources.some((x) => x.datasetId === d.id) && (d.file || d.snapshot));
  const read = (args: { link: string; part?: string; rows?: number }) => void run('source.addLink', args).then((r) => { if (r.ok && !useSources.getState().choice) { setLink(''); setFrom(null); } });
  const way = (id: 'link' | 'workspace', label: string) => <Button size="sm" disabled={!!busy} aria-expanded={from === id} className={cx(from === id && 'bg-wash')} onClick={() => { useSources.setState({ choice: null }); setFrom(from === id ? null : id); }}>{label}</Button>;
  return (
    <section aria-label="Add a source" className="mt-3">
      <input ref={picker} type="file" multiple aria-label="Files to add" tabIndex={-1} accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void addFiles(files).catch(() => {}); }} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" disabled={!!busy} onClick={() => picker.current?.click()}><Icon name="plus" size={12} />Add files</Button>
        {way('link', 'Link or Hugging Face')}
        {way('workspace', 'Workspace dataset')}
      </div>
      {from === 'link' && (choice ? <DatasetPicker key={choice.repo} choice={choice} does="Add" onCancel={() => useSources.setState({ choice: null })} onOpen={(c, rows) => read({ link, part: c.part, rows })} /> : (
        <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (link.trim()) read({ link: link.trim() }); }}>
          <input aria-label="Link to a source" autoFocus value={link} spellCheck={false} placeholder="https://" onChange={(e) => setLink(e.target.value)} className={field} />
          <Button variant="primary" type="submit" disabled={!!busy || !link.trim()}>Add</Button>
        </form>
      ))}
      {from === 'workspace' && (problem ? <p role="alert" className="mt-3 text-[12px] text-muted">The datasets can't be listed. {problem}</p>
        : !offered.length ? <p className="mt-3 text-[12px] text-muted">Your workspace has no other dataset you can open. Save a source to the workspace in Build, and it is listed here.</p> : (
          <ul aria-label="Datasets of the workspace" className="mt-3 max-h-64 divide-y divide-line overflow-y-auto border-y border-line">{offered.map((d) => (
            <li key={d.id} className="flex min-h-11 items-center gap-3 py-2 text-[13px]">
              <LayerBadge layer={d.layer} />
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{d.name}</span><span className="block truncate text-[12px] text-muted">{d.verified ? 'Verified · ' : ''}{d.owner.name} · read {day(d.readAt)}</span></span>
              <Button size="sm" disabled={!!busy} aria-label={`Add ${d.name}`} onClick={() => void run('source.open', { dataset: d.id }).then((r) => { if (r.ok) setFrom(null); })}>Add</Button>
            </li>
          ))}</ul>
        ))}
    </section>
  );
}

// ---------- Combining ----------

const Line = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <label className="block min-w-0 flex-1 text-[12px] text-ink-2">{label}<span className="mt-1 block">{children}</span></label>
);
export const Options = ({ of, none }: { of: readonly string[]; none?: string }) => <>{none !== undefined && <option value="">{none}</option>}{of.map((c) => <option key={c} value={c}>{c}</option>)}</>;

/** Several columns, picked one after another. */
export function PickColumns({ label, of, value, onChange, hint }: { label: string; of: readonly string[]; value: string[]; onChange: (v: string[]) => void; hint?: string }) {
  return (
    <div className="text-[12px] text-ink-2">
      <span>{label}</span>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {value.map((c) => <span key={c} className="inline-flex h-7 items-center gap-1 rounded-md border border-line pl-2 font-mono text-[12px] text-ink">{c}<button type="button" aria-label={`Leave out ${c}`} className="cursor-pointer px-1.5 text-muted hover:text-ink" onClick={() => onChange(value.filter((x) => x !== c))}>×</button></span>)}
        <select aria-label={label} value="" onChange={(e) => { if (e.target.value) onChange([...value, e.target.value]); }} className={cx(select, 'w-auto! max-w-52')}><Options of={of.filter((c) => !value.includes(c))} none={value.length ? 'Another column…' : 'Choose a column…'} /></select>
      </div>
      {hint && <p className="mt-1 text-muted">{hint}</p>}
    </div>
  );
}

const HOW: { id: Use['how']; label: string }[] = [{ id: 'columns', label: 'Enrich with columns (Lookup)' }, { id: 'rows', label: 'Stack rows (Append)' }, { id: 'leave', label: 'Leave it out' }];
const names = (of: readonly string[]) => (of.length > 2 ? `${of[0]} and ${of.length - 1} others` : of.join(' and '));
/** What a choice comes to, in a sentence. */
export function recipeWords(recipe: Recipe, sources: readonly Pick<OpenSource, 'id' | 'name'>[]): string {
  const name = (id: string) => sources.find((x) => x.id === id)?.name ?? id, of = (how: Use['how']) => recipe.uses.filter((u) => u.how === how).map((u) => name(u.source)), rows = of('rows'), columns = of('columns');
  return `${name(recipe.from)}${rows.length ? `, with the rows of ${names(rows)} under it` : ''}${columns.length ? `${rows.length ? ', and' : ', with'} columns from ${names(columns)}` : ''}.`;
}
/** Values as they are written, with a space at an end that shows. */
const Keys = ({ of }: { of: string[] }) => <span data-samples className="mt-1 block truncate font-mono text-[11px] text-muted" title={of.map((v) => `'${v}'`).join(', ')}>{of.length ? of.map((v, i) => <span key={v}>{i > 0 && ', '}<span className="whitespace-pre">'{v}'</span></span>) : ' '}</span>;

/** One lookup, tried before anything is combined: how many rows find something, what would come on top, and one click to put a key right. */
export function MatchBar({ look, looking, use, fixes, name, onFix, sources, recipe }: { look?: Look; looking: boolean; use: Use; fixes: Fix[]; /** The table that is looked up. */ name: string; onFix: (fix: Fix) => void; sources: OpenSource[]; recipe: Recipe }) {
  const busy = useSources((s) => !!s.busy), combined = useApp((s) => s.combined), [see, setSee] = useState<'unmatched' | 'repeated' | null>(null);
  if (look?.problem) return <p role="alert" className="text-[12px] text-bad">{look.problem}</p>;
  if (!look?.match) return <p role="status" className="text-[12px] text-muted">{looking ? 'Trying the match…' : 'Pick a column on each side to see how many rows match.'}</p>;
  const m = look.match, v = verdictOf(m), twice = use.how === 'columns' && use.expect === 'one-to-one' && m.leftRepeated > 0, ok = m.matched === m.rows && !v.repeated && !twice;
  const added = use.how === 'columns' ? combined?.pipeline.gold.columns.find((c) => c.from.some((f) => f.source === use.source) && !use.on.some((o) => o.left === c.name || o.right === c.name)) : undefined;
  return (
    <div data-match={ok ? 'ok' : 'look'} aria-busy={looking} className={cx('text-[12px]', looking && 'opacity-60')}>
      <div className="flex items-center gap-3">
        <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-wash"><span className={cx('block h-full rounded-full', ok ? 'bg-ink' : 'bg-warn')} style={{ width: `${v.pct}%` }} /></span>
        <span role="status" className="shrink-0 font-medium tabular-nums">{ok && <span className="text-good">✓ </span>}{matchedWords(m)}</span>
      </div>
      <p className="mt-1 tabular-nums text-muted">{v.added ? addedWords(m) : `${int(m.total)} → ${int(m.total)} rows`}{v.unmatched ? ` · ${int(v.unmatched)} ${v.unmatched === 1 ? 'row finds' : 'rows find'} nothing, and keep empty columns` : ''}{v.sampled ? ` · tried on ${int(m.rows)} rows` : ''}</p>
      {!!v.unmatched && <p className="mt-1.5 flex flex-wrap items-center gap-2"><button type="button" data-unmatched aria-pressed={see === 'unmatched'} onClick={() => setSee(see === 'unmatched' ? null : 'unmatched')} className="inline-flex h-6 cursor-pointer items-center rounded-full border border-edge px-2.5 text-[12px] font-medium text-ink hover:bg-wash">See rows that found nothing</button>{added && <button type="button" onClick={() => void run('filter.set', { on: 'dashboard', column: added.name, missing: 'only' })} className="inline-flex h-6 cursor-pointer items-center rounded-full border border-edge px-2.5 text-[12px] font-medium text-ink hover:bg-wash">Filter to those rows</button>}</p>}
      {!!v.repeated && <p data-fan-out className="mt-1 text-warn">{int(v.repeated)} {v.repeated === 1 ? 'key is' : 'keys are'} in {name} more than once, so {addedWords(m)}.{look.repeated?.length ? ` For example: ${look.repeated.join(', ')}.` : ''} Combining is refused until each is there once. <button type="button" data-repeated aria-pressed={see === 'repeated'} onClick={() => setSee(see === 'repeated' ? null : 'repeated')} className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-2">See those keys</button></p>}
      {see && <Trouble sources={sources} recipe={recipe} use={use} which={see} />}
      {twice && <p className="mt-1 text-warn">{int(m.leftRepeated)} {m.leftRepeated === 1 ? 'key is' : 'keys are'} found by more than one row, and this is set to one-to-one.</p>}
      {fixes.map((f) => <div key={f.id} className="mt-2 flex items-start gap-2"><button type="button" data-fix={f.id} disabled={busy || looking} onClick={() => onFix(f)} className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full border border-edge px-2.5 text-[12px] font-medium text-ink hover:bg-wash disabled:cursor-not-allowed disabled:opacity-50">{f.label}</button><span className="pt-0.5 text-ink-2">{f.why}.</span></div>)}
    </div>
  );
}

function Trouble({ sources, recipe, use, which }: { sources: OpenSource[]; recipe: Recipe; use: Use; which: 'unmatched' | 'repeated' }) {
  const { got, looking } = useTroubleRows(sources, recipe, use, which);
  if (looking && !got.rows.length) return <p role="status" className="mt-2 text-[12px] text-muted">Looking…</p>;
  if (!got.rows.length) return <p className="mt-2 text-[12px] text-muted">No rows</p>;
  return (
    <div data-trouble={which} className="mt-2 max-h-40 overflow-auto rounded-lg border border-line">
      <table className="min-w-full text-[11px] tabular-nums"><thead><tr>{got.columns.slice(0, 6).map((c) => <th key={c} className="sticky top-0 bg-faint px-2 py-1 text-left font-mono font-medium">{c}</th>)}</tr></thead>
        <tbody>{got.rows.slice(0, 20).map((r, i) => <tr key={i}>{got.columns.slice(0, 6).map((c) => <td key={c} className="border-t border-line px-2 py-0.5">{cell(r[c])}</td>)}</tr>)}</tbody></table>
    </div>
  );
}

function AfterJoin() {
  const combined = useApp((s) => s.combined);
  if (!combined) return null;
  const flow = flowOf(combined.pipeline);
  return (
    <section aria-label="Steps after the join" className="mt-6">
      <h3 className="text-[13px] font-semibold">After they are one table</h3>
      <p className="mt-1 text-[12px] text-muted">Keep some of the combined rows, choose its columns or trim spaces. The dashboard has it at once.</p>
      <div className="mt-3"><PostSteps stages={flow.gold.steps} columns={combined.pipeline.gold.columns} after={() => ({})} onLook={() => {}} /></div>
    </section>
  );
}

/** How the open sources become one table. Level one says what happens to each and whether the keys match; the rules behind it are folded under it, and open by themselves when one needs a look. */
export function Combine({ sources, staged = false }: { sources: OpenSource[]; staged?: boolean }) {
  const combined = useApp((s) => s.combined), draft = useApp((s) => !!s.repair), { busy, stopped, recipe: chosen } = useSources(), behind = useApp((s) => isBehind(s));
  const [apart, setApart] = useState(false), recipe = useMemo(() => recipeNow(sources, chosen, combined), [sources, chosen, combined]), { got: looks, looking } = useMatches(sources, recipe);
  const setRecipe = (next: Recipe) => useSources.setState({ recipe: next }), set = (use: Use) => setRecipe({ ...recipe, uses: recipe.uses.map((u) => (u.source === use.source ? use : u)) });
  const of = (id: string) => sources.find((x) => x.id === id)!, columns = (id: string) => silverColumns(of(id)).map((c) => c.name);
  const main = columns(recipe.from), using = recipe.uses.filter((u) => u.how !== 'leave'), rows = recipe.uses.some((u) => u.how === 'rows'), several = sources.length > 1;
  const ready = using.every((u) => u.how !== 'columns' || u.on.every((o) => o.left && o.right)) && (using.length > 0 || of(recipe.from).steps.length > 0 || draft);
  const cut = using.length ? [recipe.from, ...using.map((u) => u.source)].map((id) => truncated(of(id), of(id).rows)).find(Boolean) : null;
  const fix = async (f: Fix) => { for (const x of f.steps) if (!(await run('source.addStep', x)).ok) return; };
  const label = staged ? 'Combine & open dashboard' : using.length ? (combined ? 'Combine again' : 'Combine') : draft ? 'Use these rows' : 'Use the cleaned rows';
  return (
    <section aria-label="Combine" className="mt-6">
      <h3 className="text-[13px] font-semibold">{several ? 'Make one table of them' : 'Use the cleaned rows'}</h3>
      {several && <>
        <p data-recipe className="mt-1 text-[12px] text-ink-2">{recipeWords(recipe, sources)}</p>
        <div className="mt-3"><Line label="Start with (the largest is picked for you)"><select aria-label="Start with" value={recipe.from} onChange={(e) => setRecipe(startFrom(sources, recipe, e.target.value))} className={select}>{sources.map((x) => <option key={x.id} value={x.id}>{x.name} · {int(x.rows)} rows</option>)}</select></Line></div>
        <ul className="mt-3 divide-y divide-line border-y border-line">{recipe.uses.map((use) => (
          <li key={use.source} data-use={use.source} className="py-3">
            <Line label={<span className="block truncate text-[13px] font-medium text-ink" title={of(use.source).name}>{of(use.source).name}</span>}>
              <select aria-label={`What to do with ${of(use.source).name}`} value={use.how} className={select}
                onChange={(e) => { const how = e.target.value as Use['how']; const same = main.find((c) => columns(use.source).includes(c)) ?? ''; set(how === 'columns' ? { source: use.source, how, on: [{ left: same, right: same }], expect: 'many-to-one', both: 'leaveOut' } : { source: use.source, how }); }}>
                {HOW.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
              </select>
            </Line>
            {use.how === 'columns' && (
              <div className="mt-3 space-y-3">
                {use.on.map((on, i) => <KeyPair key={i} first={i === 0} left={of(recipe.from)} right={of(use.source)} on={on} onChange={(next) => set({ ...use, on: use.on.map((o, at) => (at === i ? next : o)) })} onDrop={use.on.length > 1 ? () => set({ ...use, on: use.on.filter((_, at) => at !== i) }) : undefined} />)}
                {use.on.length < 5 && <button type="button" className={cx(linkMuted, 'h-6! text-[12px]!')} onClick={() => set({ ...use, on: [...use.on, { left: '', right: '' }] })}>Match on another column too</button>}
                <MatchBar look={looks[use.source]} looking={looking} use={use} name={of(use.source).name} sources={sources} recipe={recipe} fixes={looks[use.source]?.match ? fixesFor(sources, recipe, use, looks[use.source].match!) : []} onFix={(f) => void fix(f)} />
              </div>
            )}
            {use.how === 'rows' && <UnionWarning base={of(recipe.from)} extra={of(use.source)} />}
          </li>
        ))}</ul>
      </>}
      <Rules sources={sources} recipe={recipe} looks={looks} rows={rows} main={main} set={set} setRecipe={setRecipe} />
      {cut && <p className="mt-3 text-[12px] text-warn">{cut}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!!busy || !ready || !!cut || recipe.tag === ''} onClick={() => void run('source.combine', { recipe: { ...recipe, uses: recipe.uses.map((u) => (u.how === 'columns' ? { ...u, both: u.both ?? 'leaveOut' } : u)) } })}>{label}</Button>
        {combined && !draft && (apart
          ? <span role="alert" className="flex flex-wrap items-center gap-2 text-[12px]">The dashboard goes back to {of(combined.pipeline.gold.from)?.name} alone. <Button size="sm" variant="danger" disabled={!!busy} onClick={() => void run('source.separate', {}).then(() => setApart(false))}>Take them apart</Button><Button size="sm" variant="ghost" onClick={() => setApart(false)}>Keep it</Button></span>
          : <Button variant="ghost" disabled={!!busy} onClick={() => setApart(true)}>{combined.pipeline.sources.length > 1 ? 'Take them apart' : 'Back to the rows as read'}</Button>)}
      </div>
      {behind && <p className="mt-2 text-[12px] text-warn">A source changed since. Combine again to have it on the dashboard.</p>}
      {(stopped || combined) && <><h3 className="mt-6 text-[13px] font-semibold">{stopped ? 'How far it got' : 'On the dashboard now'}</h3><Report report={stopped ?? combined!.report} /></>}
    </section>
  );
}

/** Two columns that say the same thing, with a few values of each to compare by eye. */
function KeyPair({ first, left, right, on, onChange, onDrop }: { first: boolean; left: OpenSource; right: OpenSource; on: { left: string; right: string }; onChange: (on: { left: string; right: string }) => void; onDrop?: () => void }) {
  const samples = [useSampleKeys(left, on.left), useSampleKeys(right, on.right)];
  const side = (label: string, x: OpenSource, value: string, at: 'left' | 'right', keys: string[]) => <Line label={label}><select aria-label={`Column of ${x.name}`} value={value} onChange={(e) => onChange({ ...on, [at]: e.target.value })} className={select}><Options of={silverColumns(x).map((c) => c.name)} none="Choose a column…" /></select><Keys of={value ? keys : []} /></Line>;
  return (
    <div className="flex items-start gap-2">
      {side(first ? `Where ${left.name}` : 'and where', left, on.left, 'left', samples[0])}
      <span aria-hidden className="pt-6 text-[13px] text-muted">=</span>
      {side(`in ${right.name}`, right, on.right, 'right', samples[1])}
      {onDrop && <Button size="sm" variant="ghost" aria-label="Leave out this match" className="mt-5 px-1.5!" onClick={onDrop}>×</Button>}
    </div>
  );
}

/** Columns of a stacked source that don't match the table they are added to. */
export function UnionWarning({ base, extra }: { base: OpenSource; extra: OpenSource }) {
  const diff = unionDiff(silverColumns(base), silverColumns(extra));
  if (diff.clean) return null;
  return (
    <div data-union-diff role="status" className="mt-2 rounded-lg border border-line bg-warn-soft px-3 py-2 text-[12px] text-ink">
      <p className="font-medium text-warn">Columns don't match cleanly</p>
      <p className="mt-1 text-ink-2">{unionDiffWords(diff, extra.name, base.name)}</p>
      <p className="mt-1 tabular-nums text-muted">{diff.matched.length} matched · {diff.onlyBase.length} only in {base.name} · {diff.onlyExtra.length} only in {extra.name}</p>
    </div>
  );
}

/** What needs a look in the rules: a name both have, a key that is there again, a lookup set to one-to-one that isn't, and stacked columns that don't match. */
export const alertsIn = (sources: readonly OpenSource[], recipe: Recipe, looks: Record<string, Look>): number => recipe.uses.reduce((n, u) => {
  if (u.how === 'rows') {
    const base = sources.find((x) => x.id === recipe.from), extra = sources.find((x) => x.id === u.source);
    return n + (base && extra && !unionDiff(silverColumns(base), silverColumns(extra)).clean ? 1 : 0);
  }
  if (u.how !== 'columns') return n;
  const m = looks[u.source]?.match;
  return n + (taken(sources, recipe, u).length ? 1 : 0) + (m && verdictOf(m).repeated ? 1 : 0) + (m && u.expect === 'one-to-one' && m.leftRepeated ? 1 : 0);
}, 0);

function Rules({ sources, recipe, looks, rows, main, set, setRecipe }: { sources: OpenSource[]; recipe: Recipe; looks: Record<string, Look>; rows: boolean; main: string[]; set: (use: Use) => void; setRecipe: (next: Recipe) => void }) {
  const alerts = alertsIn(sources, recipe, looks), [open, setOpen] = useState<boolean | null>(null), name = (id: string) => sources.find((x) => x.id === id)!.name;
  const lookups = recipe.uses.filter((u) => u.how === 'columns');
  return (
    <Fold label={lookups.length ? 'Advanced join rules' : 'Safety checks'} says={alerts ? `${alerts} to check` : 'Nothing to check'} tone={alerts ? 'warn' : undefined} open={open ?? alerts > 0} onOpen={setOpen} className="mt-3">
      <div className="space-y-4">
        {lookups.map((use) => {
          const both = taken(sources, recipe, use), of = name(use.source), words = takenWords(sources, recipe.from, takenBy(sources, recipe, use));
          return (
            <div key={use.source} className="space-y-3">
              <Line label={`Each row of ${of} is found`}><select aria-label={`How often a row of ${of} may be found`} value={use.expect} onChange={(e) => set({ ...use, expect: e.target.value as typeof use.expect })} className={select}><option value="many-to-one">By many rows (many-to-one)</option><option value="one-to-one">By one row at most (one-to-one)</option></select></Line>
              {!!both.length && <Line label={<span className="text-warn">{words.join('. ')}</span>}><select aria-label={`Columns both have, in ${of}`} value={use.both ?? 'leaveOut'} onChange={(e) => set({ ...use, both: e.target.value as 'leaveOut' | 'rename' })} className={select}><option value="leaveOut">Leave out the ones looked up</option><option value="rename">Keep both, renaming the ones looked up</option></select></Line>}
            </div>
          );
        })}
        {recipe.uses.filter((u) => u.how === 'rows').map((u) => {
          const base = sources.find((x) => x.id === recipe.from), extra = sources.find((x) => x.id === u.source);
          return base && extra ? <UnionWarning key={u.source} base={base} extra={extra} /> : null;
        })}
        {rows && (
          <label className="flex flex-wrap items-center gap-2 text-[12px] text-ink-2"><input type="checkbox" checked={recipe.tag !== undefined} onChange={(e) => { const { tag: _, ...r } = recipe; setRecipe(e.target.checked ? { ...r, tag: main.includes('source') ? 'source_file' : 'source' } : r); }} className="accent-[var(--color-button)]" />Add a column that says which source each row is from{recipe.tag !== undefined && <input aria-label="Name of that column" value={recipe.tag} onChange={(e) => setRecipe({ ...recipe, tag: e.target.value })} className={cx(field, 'w-36!')} />}</label>
        )}
        <PickColumns label="One row per (optional)" of={main} value={recipe.grain} onChange={(grain) => setRecipe({ ...recipe, grain })} hint="The columns that together name a row, such as an order number. Combining is refused when two rows have the same." />
      </div>
    </Fold>
  );
}

/** What each step did, in counts. */
export function Report({ report }: { report: BuildReport }) {
  const name = (id: string) => report.sources.find((x) => x.id === id)?.name;
  return (
    <div className="mt-2 overflow-x-auto">
      <table aria-label="What each step did" className="w-full text-[13px] tabular-nums [&_td]:py-2 [&_td]:pr-4 [&_th]:py-1 [&_th]:pr-4 [&_th]:font-medium">
        <thead className="text-left text-[12px] text-muted"><tr><th>Step</th><th className="text-right">Rows in</th><th className="text-right">Rows out</th></tr></thead>
        <tbody>
          {report.sources.map((x) => <tr key={x.id} className="border-t border-line"><td>Read {x.name}</td><td /><td className="text-right">{int(x.rows)}</td></tr>)}
          {report.steps.map((x) => { const warning = stepWarning(x); return <tr key={`${x.source} ${x.id}`} data-step={x.op} className="border-t border-line align-top"><td>{x.says}{x.source && report.sources.length > 1 && <span className="block text-[12px] text-muted">{name(x.source)}</span>}{warning && <span className="block text-[12px] text-warn">{warning}</span>}</td><td className="text-right">{int(x.rowsIn)}</td><td className="text-right">{int(x.rowsOut)}</td></tr>; })}
          {!!report.rows && <tr className="border-t border-line font-medium"><td>Result</td><td /><td className="text-right">{int(report.rows)}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
