// Several sources in Explore: what is open, adding a file or a dataset of the workspace, and making one table of them.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { startWith, silverColumns, taken, type Recipe, type Use } from '../core/combine';
import { ACCEPTED_FILES } from '../core/dataFormat';
import { stepWarning, truncated, type BuildReport, type OpenSource } from '../core/pipeline';
import { LAYER_INFO, type Layer } from '../core/registry';
import { addFiles, isBehind, loadDatasets, sourcesNow, usedNow, useSources, whyAlone } from '../app/sources';
import { useApp } from '../app/store';
import { run } from '../tools';
import { int } from './format';
import { Icon } from './icons';
import { Button, cx } from './primitives';
import { field, linkMuted } from './startStyle';
import { day } from './Trust';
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
  const count = useApp((s) => s.sources.length);
  return (
    <button onClick={() => useSources.setState({ open: true, error: '', stopped: null })} aria-label="Data sources" title="The data that is open. Add a file or a dataset of your workspace, and combine them" className={className}>
      <Icon name="server" size={14} /><span className="max-sm:hidden">Data sources{count > 1 ? ` · ${count}` : ''}</span>
    </button>
  );
}

export function SourcesDialog() {
  const open = useSources((s) => s.open) && useApp.getState().phase !== 'empty';
  return open ? <Sources onClose={() => useSources.setState({ open: false, error: '', stopped: null })} /> : null;
}

function Sources({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), picker = useRef<HTMLInputElement>(null);
  const { busy, error, list, problem } = useSources();
  const sources = useOpenSources(), combined = useApp((s) => s.combined), alone = useApp((s) => whyAlone(s)), used = usedNow({ ...useApp.getState(), sources, combined });
  useEffect(() => { box.current?.showModal(); void loadDatasets(); }, []);
  const offered = list.filter((d) => !sources.some((x) => x.datasetId === d.id) && (d.file || d.snapshot));
  const lost = !!combined && !useApp.getState().sources.length;
  return (
    <dialog ref={box} aria-label="Data sources" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }} onClick={(e) => { if (e.target === box.current && !busy) onClose(); }}
      className="m-auto flex max-h-[min(860px,calc(100dvh-32px))] w-[calc(100vw-32px)] max-w-[720px] flex-col rounded-xl border border-line bg-panel p-0 text-ink shadow-xl backdrop:bg-black/30">
      <header className="shrink-0 border-b border-line px-6 py-4 max-sm:px-4">
        <h2 className="text-[16px] font-semibold">Data sources</h2>
        <p className="mt-0.5 text-[12px] text-muted">{alone ?? 'Files stay in this browser. The dashboard changes only when you combine them.'}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 max-sm:px-4">
        {!alone && <>
          <section aria-label="Open sources">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-[13px] font-semibold">Open now</h3>
              <input ref={picker} type="file" multiple aria-label="Files to add" tabIndex={-1} accept={ACCEPTED_FILES} className="sr-only" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void addFiles(files).catch(() => {}); }} />
              <Button size="sm" disabled={!!busy} onClick={() => picker.current?.click()}><Icon name="plus" size={12} />Add a file</Button>
            </div>
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {sources.map((x) => (
                <li key={x.id} data-source={x.id} className="flex min-h-11 items-center gap-3 py-2 text-[13px]">
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium" title={x.name}>{x.name}</span><span className={cx('block text-[12px] tabular-nums', x.pulled.totalRows ? 'text-warn' : 'text-muted')}>{rowsOf(x)} · {x.columns.length} columns{x.steps.length ? ` · ${x.steps.length} cleaning ${x.steps.length === 1 ? 'step' : 'steps'}` : ''}</span></span>
                  {used.includes(x.id) ? <span className="shrink-0 text-[12px] text-muted">On the dashboard</span>
                    : <Button size="sm" variant="ghost" disabled={!!busy} aria-label={`Close ${x.name}`} onClick={() => void run('source.remove', { source: x.id })}>Close</Button>}
                </li>
              ))}
            </ul>
            {lost && <p className="mt-2 text-[12px] text-muted">The files this was combined from aren't kept in this browser. Add them again to combine them another way.</p>}
          </section>
          {(!!offered.length || problem) && (
            <section aria-label="Datasets of the workspace" className="mt-6">
              <h3 className="text-[13px] font-semibold">From your workspace</h3>
              {problem ? <p role="alert" className="mt-1.5 text-[12px] text-muted">They can't be listed. {problem}</p> : (
                <ul className="mt-2 max-h-56 divide-y divide-line overflow-y-auto border-y border-line">{offered.map((d) => (
                  <li key={d.id} className="flex min-h-11 items-center gap-3 py-2 text-[13px]">
                    <LayerBadge layer={d.layer} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{d.name}</span><span className="block truncate text-[12px] text-muted">{d.owner.name} · read {day(d.readAt)}</span></span>
                    <Button size="sm" disabled={!!busy} aria-label={`Add ${d.name}`} onClick={() => void run('source.open', { dataset: d.id })}>Add</Button>
                  </li>
                ))}</ul>
              )}
            </section>
          )}
          {!lost && (sources.length > 1 || sources.some((x) => x.steps.length) || combined) && <Combine key={sources.map((x) => `${x.id}${x.steps.length}`).join()} sources={sources} />}
        </>}
      </div>
      <footer className="shrink-0 border-t border-line px-6 py-3 max-sm:px-4">
        {error && <div className="mb-3 [&>p]:mt-0"><Problem>{error}</Problem></div>}
        <div className="flex items-center justify-end gap-3"><p role="status" className="mr-auto text-[12px] text-muted">{busy}</p><Button variant="ghost" disabled={!!busy} onClick={onClose}>Done</Button></div>
      </footer>
    </dialog>
  );
}

// ---------- Combining ----------

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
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

const HOW: { id: Use['how']; label: string }[] = [{ id: 'rows', label: 'Add its rows' }, { id: 'columns', label: 'Look up columns' }, { id: 'leave', label: 'Leave it out' }];

function Combine({ sources }: { sources: OpenSource[] }) {
  const combined = useApp((s) => s.combined), { busy, stopped } = useSources(), behind = useApp((s) => isBehind(s));
  const [recipe, setRecipe] = useState<Recipe>(() => startWith(sources, combined?.pipeline)), [apart, setApart] = useState(false);
  const set = (use: Use) => setRecipe((r) => ({ ...r, uses: r.uses.map((u) => (u.source === use.source ? use : u)) }));
  const of = (id: string) => sources.find((x) => x.id === id)!, columns = (id: string) => silverColumns(of(id)).map((c) => c.name);
  const main = columns(recipe.from), using = recipe.uses.filter((u) => u.how !== 'leave'), rows = recipe.uses.some((u) => u.how === 'rows');
  const ready = using.every((u) => u.how !== 'columns' || u.on.every((o) => o.left && o.right)) && (using.length > 0 || of(recipe.from).steps.length > 0);
  const cut = using.length ? [recipe.from, ...using.map((u) => u.source)].map((id) => truncated(of(id), of(id).rows)).find(Boolean) : null;
  return (
    <section aria-label="Combine" className="mt-6">
      <h3 className="text-[13px] font-semibold">{sources.length > 1 ? 'Make one table of them' : 'Use the cleaned rows'}</h3>
      {sources.length > 1 && <>
        <div className="mt-2 max-w-72"><Line label="Start with"><select aria-label="Start with" value={recipe.from} onChange={(e) => { const first = of(e.target.value); setRecipe(startWith([first, ...sources.filter((x) => x !== first)])); }} className={select}>{sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Line></div>
        <ul className="mt-3 divide-y divide-line border-y border-line">{recipe.uses.map((use) => {
          const both = taken(sources, recipe, use), own = columns(use.source);
          return (
            <li key={use.source} data-use={use.source} className="py-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="min-w-32 flex-1 truncate text-[13px] font-medium" title={of(use.source).name}>{of(use.source).name}</span>
                <select aria-label={`What to do with ${of(use.source).name}`} value={use.how} className={cx(select, 'w-44!')}
                  onChange={(e) => { const how = e.target.value as Use['how']; const same = main.find((c) => own.includes(c)) ?? ''; set(how === 'columns' ? { source: use.source, how, on: [{ left: same, right: same }], expect: 'many-to-one', both: 'leaveOut' } : { source: use.source, how }); }}>
                  {HOW.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
                </select>
              </div>
              {use.how === 'columns' && (
                <div className="mt-3 space-y-3">
                  {use.on.map((on, i) => {
                    const change = (to: Partial<typeof on>) => set({ ...use, on: use.on.map((o, at) => (at === i ? { ...o, ...to } : o)) });
                    return (
                      <div key={i} className="flex items-end gap-3">
                        <Line label={i ? 'and where' : 'Find its row where'}><select aria-label={`Column of ${of(recipe.from).name}`} value={on.left} onChange={(e) => change({ left: e.target.value })} className={select}><Options of={main} none="Choose a column…" /></select></Line>
                        <span className="pb-1.5 text-[13px] text-muted">is</span>
                        <Line label={`in ${of(use.source).name}`}><select aria-label={`Column of ${of(use.source).name}`} value={on.right} onChange={(e) => change({ right: e.target.value })} className={select}><Options of={own} none="Choose a column…" /></select></Line>
                        {use.on.length > 1 && <Button size="sm" variant="ghost" aria-label={`Leave out this match`} className="mb-0.5" onClick={() => set({ ...use, on: use.on.filter((_, at) => at !== i) })}>×</Button>}
                      </div>
                    );
                  })}
                  {use.on.length < 5 && <button type="button" className={linkMuted} onClick={() => set({ ...use, on: [...use.on, { left: '', right: '' }] })}>Match on another column too</button>}
                  <div className="flex flex-wrap gap-3">
                    <Line label="How often it may be found"><select aria-label={`How often a row of ${of(use.source).name} may be found`} value={use.expect} onChange={(e) => set({ ...use, expect: e.target.value as typeof use.expect })} className={select}><option value="many-to-one">By many rows (many-to-one)</option><option value="one-to-one">By one row at most (one-to-one)</option></select></Line>
                    {!!both.length && <Line label={`Both have ${both.slice(0, 3).join(', ')}${both.length > 3 ? ` and ${both.length - 3} more` : ''}`}><select aria-label={`Columns both have, in ${of(use.source).name}`} value={use.both ?? 'leaveOut'} onChange={(e) => set({ ...use, both: e.target.value as 'leaveOut' | 'rename' })} className={select}><option value="leaveOut">Leave out the ones looked up</option><option value="rename">Keep both, renaming the ones looked up</option></select></Line>}
                  </div>
                </div>
              )}
            </li>
          );
        })}</ul>
        {rows && (
          <label className="mt-3 flex items-center gap-2 text-[12px] text-ink-2"><input type="checkbox" checked={recipe.tag !== undefined} onChange={(e) => setRecipe(({ tag: _, ...r }) => (e.target.checked ? { ...r, tag: main.includes('source') ? 'source_file' : 'source' } : r))} className="accent-[var(--color-button)]" />Add a column that says which source each row is from{recipe.tag !== undefined && <input aria-label="Name of that column" value={recipe.tag} onChange={(e) => setRecipe({ ...recipe, tag: e.target.value })} className={cx(field, 'w-36!')} />}</label>
        )}
      </>}
      <div className="mt-3"><PickColumns label="One row per (optional)" of={main} value={recipe.grain} onChange={(grain) => setRecipe({ ...recipe, grain })} hint="The columns that together name a row, such as an order number. Combining is refused when two rows have the same." /></div>
      {cut && <p className="mt-3 text-[12px] text-warn">{cut}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!!busy || !ready || !!cut || recipe.tag === ''} onClick={() => void run('source.combine', { recipe: { ...recipe, uses: recipe.uses.map((u) => (u.how === 'columns' ? { ...u, both: u.both ?? 'leaveOut' } : u)) } })}>{using.length ? (combined ? 'Combine again' : 'Combine') : 'Use the cleaned rows'}</Button>
        {combined && (apart
          ? <span role="alert" className="flex flex-wrap items-center gap-2 text-[12px]">The dashboard goes back to {of(combined.pipeline.gold.from)?.name} alone. <Button size="sm" variant="danger" disabled={!!busy} onClick={() => void run('source.separate', {}).then(() => setApart(false))}>Take them apart</Button><Button size="sm" variant="ghost" onClick={() => setApart(false)}>Keep it</Button></span>
          : <Button variant="ghost" disabled={!!busy} onClick={() => setApart(true)}>{combined.pipeline.sources.length > 1 ? 'Take them apart' : 'Back to the rows as read'}</Button>)}
      </div>
      {behind && <p className="mt-2 text-[12px] text-warn">A source was cleaned another way since. Combine again to have it on the dashboard.</p>}
      {(stopped || combined) && <><h3 className="mt-6 text-[13px] font-semibold">{stopped ? 'How far it got' : 'On the dashboard now'}</h3><Report report={stopped ?? combined!.report} /></>}
    </section>
  );
}

/** What each step did, in counts. */
export function Report({ report }: { report: BuildReport }) {
  const name = (id: string) => report.sources.find((x) => x.id === id)?.name;
  return (
    <div className="mt-2 overflow-x-auto">
      <table aria-label="What each step did" className="w-full text-[13px] tabular-nums [&_td]:py-2 [&_td]:pr-4 [&_th]:py-1 [&_th]:pr-4 [&_th]:font-medium">
        <thead className="text-left text-[12px] text-muted"><tr><th>Step</th><th className="text-right">Rows in</th><th className="text-right">Rows out</th><th className="pl-2">Worth a look</th></tr></thead>
        <tbody>
          {report.sources.map((x) => <tr key={x.id} className="border-t border-line"><td>Read {x.name}</td><td /><td className="text-right">{int(x.rows)}</td><td /></tr>)}
          {report.steps.map((x) => { const warning = stepWarning(x); return <tr key={`${x.source} ${x.id}`} data-step={x.op} className="border-t border-line align-top"><td>{x.says}{x.source && report.sources.length > 1 && <span className="block text-[12px] text-muted">{name(x.source)}</span>}</td><td className="text-right">{int(x.rowsIn)}</td><td className="text-right">{int(x.rowsOut)}</td><td className="pl-2 text-[12px] text-warn">{warning}</td></tr>; })}
          {!!report.rows && <tr className="border-t border-line font-medium"><td>Result</td><td /><td className="text-right">{int(report.rows)}</td><td /></tr>}
        </tbody>
      </table>
    </div>
  );
}
