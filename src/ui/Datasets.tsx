// Build's Datasets tab: how the open data was made, cleaning each source of it, and what the workspace keeps.
import { Fragment, useEffect, useState } from 'react';
import { silverColumns } from '../core/combine';
import { CAST_TYPES, compilePipeline, MAX_STEPS, stepWarning, type NewStep, type OpenSource, type Pipeline } from '../core/pipeline';
import { LAYER_INFO, type Dataset } from '../core/registry';
import { isBehind, loadDatasets, useSources, whyAlone } from '../app/sources';
import { iMay, roleIn, useAccount, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { LOCAL } from '../app/workspace';
import { run } from '../tools';
import { Dialog } from './Dialog';
import { bytes, int } from './format';
import { PiiBadge } from './Personal';
import { Button, Card, cx } from './primitives';
import { LayerBadge, Options, PickColumns, Report, rowsOf, useOpenSources } from './Sources';
import { field, fieldLabel } from './startStyle';
import { day } from './Trust';
import { Problem } from './Welcome';

/** @guide data 18 Clean a source, and keep it in the workspace
 * In [[Build]], [[Datasets]] shows each source that is open, with what is done to it before it is combined. [[Add a step]] reads a column as another type, renames it or leaves it out, keeps some of the rows, writes values another way, keeps one row for each key, or runs a query of your own. Each step is tried on the rows first and says how many went in and came out.
 *
 * [[Save to workspace]] uploads one source, so that you can open it again in [[Explore]] under [[Data sources]], here or on another computer. It is kept as one of these:
 *
 * - **Raw:** the rows as they were read.
 * - **Silver:** the rows after your cleaning steps.
 * - **Gold:** the table behind a Data Product. It is listed by itself when a draft is made.
 *
 * Only you, the Engineers and the Owners can open raw and Silver. Viewers see Gold alone, and only once an Engineer has published it.
 */

export function DatasetsPanel() {
  const sources = useOpenSources(), combined = useApp((s) => s.combined), alone = useApp((s) => whyAlone(s)), behind = useApp((s) => isBehind(s));
  const { busy, error } = useSources();
  return (
    <div className="space-y-4">
      <Registry />
      {alone ? <p className="text-[13px] text-ink-2">{alone}</p> : (
        <Card title="Open now" right={<Button size="sm" onClick={() => useSources.setState({ open: true, error: '', stopped: null })}>{sources.length > 1 ? 'Combine…' : 'Add a source…'}</Button>}>
          {error && <div className="mb-3 [&>p]:mt-1"><Problem>{error}</Problem></div>}
          <p role="status" className={busy ? 'pb-2 text-[12px] text-muted' : 'sr-only'}>{busy}</p>
          <ul className="divide-y divide-line">{sources.map((x) => <Source key={x.id} source={x} />)}</ul>
        </Card>
      )}
      {combined && (
        <Card title="How the open data was made">
          {behind && <p className="mt-1 text-[12px] text-warn">A source was cleaned another way since. Combine again to have it on the dashboard.</p>}
          <Report report={combined.report} />
          <PipelineSql pipeline={combined.pipeline} />
        </Card>
      )}
    </div>
  );
}

/** The SQL each step compiles to, for who wants to check it. */
function PipelineSql({ pipeline }: { pipeline: Pipeline }) {
  const { stages, columns } = compilePipeline(pipeline);
  return (
    <details className="group/sql mt-3">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-[12px] text-ink-2 hover:text-ink"><span aria-hidden className="transition-transform duration-150 group-open/sql:rotate-90">▸</span>SQL of each step, and where each column is from</summary>
      <ol className="mt-3 space-y-3">{stages.map((x) => <li key={`${x.source} ${x.id}`}><p className="text-[12px] font-medium">{x.says}</p><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-wash px-2.5 py-2 font-mono text-[12px]">{x.sql}</pre></li>)}</ol>
      <table aria-label="Where each column is from" className="mt-4 w-full text-[12px] [&_td]:py-1.5 [&_td]:pr-4 [&_th]:pr-4 [&_th]:font-medium">
        <thead className="text-left text-muted"><tr><th className="py-1">Column</th><th>Type</th><th>From</th></tr></thead>
        <tbody>{columns.map((c) => <tr key={c.name} className="border-t border-line align-top"><td className="font-mono">{c.name}{c.personal && <PiiBadge why="about one person" />}</td><td className="text-ink-2">{c.type}</td><td className="font-mono text-ink-2">{c.from.map((f) => `${pipeline.sources.find((x) => x.id === f.source)?.name}: ${f.column}`).join(', ') || 'Added while combining'}</td></tr>)}</tbody>
      </table>
    </details>
  );
}

// ---------- One source ----------

function Source({ source: x }: { source: OpenSource }) {
  const [adding, setAdding] = useState(false), [saving, setSaving] = useState(false);
  const busy = useSources((s) => !!s.busy), counts = useSources((s) => s.counts[x.id]), known = useSources((s) => s.list.find((d) => d.id === x.datasetId));
  const saves = useWorkspace(() => iMay('dataset.register'));
  return (
    <li data-source={x.id} className="py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-40 flex-1"><span className="block truncate text-[13px] font-medium" title={x.name}>{x.name}</span><span className={cx('block text-[12px] tabular-nums', x.pulled.totalRows ? 'text-warn' : 'text-muted')}>{rowsOf(x)} · {x.columns.length} columns{x.pulled.at ? ` · read ${day(x.pulled.at)}` : ''}{known && !x.steps.length ? ' · in the workspace' : ''}</span></span>
        {!adding && x.steps.length < MAX_STEPS && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAdding(true)}>Add a step</Button>}
        {saves && (!known || x.steps.length > 0) && <Button size="sm" disabled={busy} onClick={() => setSaving(true)}>Save to workspace</Button>}
      </div>
      {!!x.steps.length && (
        <ol aria-label={`Steps of ${x.name}`} className="mt-2 border-l border-line pl-3">{x.steps.map((step, i) => {
          const r = counts?.steps.find((c) => c.id === step.id), warning = r && stepWarning(r);
          return (
            <li key={step.id} data-step={step.op} className="flex min-h-8 items-center gap-3 text-[13px]">
              <span className="min-w-0 flex-1">{i + 1}. {says(x, step.id)}{warning && <span className="ml-2 text-[12px] text-warn">{warning}</span>}</span>
              {r && <span className="shrink-0 text-[12px] tabular-nums text-muted">{r.rowsIn === r.rowsOut ? `${int(r.rowsOut)} rows` : `${int(r.rowsIn)} → ${int(r.rowsOut)} rows`}</span>}
              <Button size="sm" variant="ghost" disabled={busy} aria-label={`Take back step ${i + 1}`} onClick={() => void run('source.dropStep', { source: x.id, step: step.id })}>Take back</Button>
            </li>
          );
        })}</ol>
      )}
      {adding && <StepForm source={x} onDone={() => setAdding(false)} />}
      {saving && <SaveDialog source={x} onClose={() => setSaving(false)} />}
    </li>
  );
}
const says = (x: OpenSource, step: string) => {
  const bare: Pipeline = { v: 1, compiler: 1, request: '', sources: [x], silver: [{ id: 's', source: x.id, steps: x.steps }], gold: { grain: [], from: x.id, steps: [], columns: [] } };
  return compilePipeline(bare).stages.find((s) => s.id === step)?.says ?? '';
};

const KINDS: { op: NewStep['op']; label: string }[] = [
  { op: 'cast', label: 'Read a column as another type' }, { op: 'rename', label: 'Rename a column' }, { op: 'dropColumn', label: 'Leave out a column' }, { op: 'keepRows', label: 'Keep some rows' },
  { op: 'mapValues', label: 'Write a value another way' }, { op: 'dedupe', label: 'Keep one row for each key' }, { op: 'sql', label: 'Run a query' },
];
const TYPES: Record<(typeof CAST_TYPES)[number], string> = { DATE: 'Date', DOUBLE: 'Number', BIGINT: 'Whole number', VARCHAR: 'Text' };

function StepForm({ source, onDone }: { source: OpenSource; onDone: () => void }) {
  const columns = silverColumns(source), names = columns.map((c) => c.name);
  const [op, setOp] = useState<NewStep['op']>('cast'), [column, setColumn] = useState(names[0]), [to, setTo] = useState(''), [from, setFrom] = useState(''), [type, setType] = useState<(typeof CAST_TYPES)[number]>('DATE');
  const [low, setLow] = useState(''), [high, setHigh] = useState(''), [keep, setKeep] = useState(''), [key, setKey] = useState<string[]>([]), [latest, setLatest] = useState(names[0]), [sql, setSql] = useState('SELECT *\nFROM input\nWHERE ');
  const busy = useSources((s) => !!s.busy), kind = columns.find((c) => c.name === column)?.type ?? '', text = !/INT|DOUBLE|FLOAT|DECIMAL|DATE|TIMESTAMP|BOOLEAN/.test(kind), numeric = /INT|DOUBLE|FLOAT|DECIMAL/.test(kind);
  const bound = (v: string) => (numeric ? Number(v) : v);
  const step = ((): NewStep | null => {
    if (op === 'cast') return { op, column, to: type };
    if (op === 'rename') return to.trim() ? { op, column, to: to.trim() } : null;
    if (op === 'dropColumn') return { op, column };
    if (op === 'mapValues') return from ? { op, column, map: [{ from, to }] } : null;
    if (op === 'dedupe') return key.length ? { op, key, keepLatestBy: latest } : null;
    if (op === 'sql') return sql.trim() ? { op, sql } : null;
    if (kind === 'BOOLEAN') return { op: 'keepRows', filter: { field: column, keep: [keep !== 'false'] } };
    if (text) { const values = keep.split(',').map((v) => v.trim()).filter(Boolean); return values.length ? { op: 'keepRows', filter: { field: column, keep: values } } : null; }
    if (numeric && [low, high].some((v) => v.trim() && !Number.isFinite(Number(v)))) return null;
    return low.trim() || high.trim() ? { op: 'keepRows', filter: { field: column, ...(low.trim() ? { min: bound(low) } : {}), ...(high.trim() ? { max: bound(high) } : {}) } } : null;
  })();
  const input = (label: string, value: string, set: (v: string) => void, more: object = {}) => <label className="min-w-36 flex-1 text-[12px] text-ink-2">{label}<input value={value} onChange={(e) => set(e.target.value)} className={cx(field, 'mt-1')} {...more} /></label>;
  return (
    <form aria-label={`A step for ${source.name}`} className="mt-3 rounded-lg border border-line px-3 py-3" onSubmit={(e) => { e.preventDefault(); if (step) void run('source.addStep', { source: source.id, step }).then((r) => { if (r.ok) onDone(); }); }}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-52 flex-1 text-[12px] text-ink-2">Step<select value={op} onChange={(e) => setOp(e.target.value as NewStep['op'])} className={cx(field, 'mt-1 cursor-pointer')}>{KINDS.map((k) => <option key={k.op} value={k.op}>{k.label}</option>)}</select></label>
        {op !== 'dedupe' && op !== 'sql' && <label className="min-w-36 flex-1 text-[12px] text-ink-2">Column<select value={column} onChange={(e) => setColumn(e.target.value)} className={cx(field, 'mt-1 cursor-pointer')}><Options of={names} /></select></label>}
        {op === 'cast' && <label className="min-w-36 flex-1 text-[12px] text-ink-2">As<select value={type} onChange={(e) => setType(e.target.value as typeof type)} className={cx(field, 'mt-1 cursor-pointer')}>{CAST_TYPES.map((t) => <option key={t} value={t}>{TYPES[t]}</option>)}</select></label>}
        {op === 'rename' && input('New name', to, setTo)}
        {op === 'mapValues' && <>{input('Where it says', from, setFrom)}{input('Write', to, setTo)}</>}
        {op === 'keepRows' && (kind === 'BOOLEAN' ? <label className="min-w-36 flex-1 text-[12px] text-ink-2">Is<select value={keep || 'true'} onChange={(e) => setKeep(e.target.value)} className={cx(field, 'mt-1 cursor-pointer')}><option value="true">Yes</option><option value="false">No</option></select></label>
          : text ? input('Is one of, with commas between', keep, setKeep) : <>{input('From', low, setLow, numeric ? { inputMode: 'decimal' } : { type: 'date' })}{input('To', high, setHigh, numeric ? { inputMode: 'decimal' } : { type: 'date' })}</>)}
      </div>
      {op === 'dedupe' && <div className="mt-3 flex flex-wrap gap-4"><PickColumns label="One row for each" of={names} value={key} onChange={setKey} /><label className="min-w-36 text-[12px] text-ink-2">Keep the latest by<select value={latest} onChange={(e) => setLatest(e.target.value)} className={cx(field, 'mt-1 cursor-pointer')}><Options of={names} /></select></label></div>}
      {op === 'sql' && <label className="mt-3 block text-[12px] text-ink-2">One SELECT that reads <code className="font-mono">input</code>, the rows of the step before, and gives back every column<textarea value={sql} onChange={(e) => setSql(e.target.value)} rows={4} spellCheck={false} className={cx(field, 'mt-1 h-auto! py-2 font-mono text-[12px]!')} /></label>}
      <div className="mt-3 flex gap-2"><Button size="sm" variant="primary" type="submit" disabled={busy || !step}>Add the step</Button><Button size="sm" variant="ghost" type="button" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function SaveDialog({ source: x, onClose }: { source: OpenSource; onClose: () => void }) {
  const team = useWorkspace((s) => s.current?.name), { busy, error } = useSources();
  const [name, setName] = useState(x.name.replace(/\.[a-z0-9]{1,8}$/i, '')), [grain, setGrain] = useState<string[]>([]);
  const columns = silverColumns(x), personal = columns.filter((c) => c.personal).map((c) => c.name), layer = x.steps.length ? 'silver' : 'raw';
  useEffect(() => useSources.setState({ error: '' }), []);
  return (
    <Dialog wide title={`Save ${x.name} to the workspace`} busy={!!busy} onClose={onClose} actions={<><p role="status" className="mr-auto self-center text-[12px] text-muted">{busy}</p><Button variant="ghost" disabled={!!busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!!busy || !name.trim()} onClick={() => void run('dataset.register', { source: x.id, name: name.trim(), grain }).then((r) => { if (r.ok) onClose(); })}>{LOCAL ? 'Save it' : 'Upload and save'}</Button></>}>
      <label className="mt-4 block"><span className={fieldLabel}>Name</span><input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} className={field} /></label>
      <div className="mt-4"><PickColumns label="One row per (optional)" of={columns.map((c) => c.name)} value={grain} onChange={setGrain} /></div>
      <dl className="mt-4 space-y-3 border-t border-line pt-4 text-[13px] text-ink-2">
        <div><dt className="font-medium text-ink">{LOCAL ? 'Saved' : 'Uploaded'}</dt><dd className="mt-0.5">As <b className="font-medium text-ink">{LAYER_INFO[layer].label}</b>: every row of {columns.length} {columns.length === 1 ? 'column' : 'columns'}{layer === 'silver' ? ', after its cleaning steps' : ''}: <span className="break-words font-mono text-[12px]">{columns.map((c) => c.name).join(', ')}</span></dd>
          {!!personal.length && <dd className="mt-1 text-warn">{personal.map((c) => `“${c}”`).join(', ')} may say who someone is. Add a step that leaves {personal.length === 1 ? 'it' : 'them'} out first if the others don't need {personal.length === 1 ? 'it' : 'them'}.</dd>}</div>
        <div><dt className="font-medium text-ink">Who can open it</dt><dd className="mt-0.5">{LOCAL ? 'Only you. It stays in this tab, and is gone when you reload.' : <>You, and the Engineers and Owners of {team}. Viewers can't open it or see that it is there. It is stored with Supabase, where the owner of this site can reach it.</>}</dd></div>
      </dl>
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}

// ---------- The registry ----------

function Registry() {
  const { list, problem, of, busy } = useSources(), team = useWorkspace((s) => s.current), me = useAccount((s) => s.user?.id), role = useWorkspace(roleIn);
  const [shown, setShown] = useState(''), [removing, setRemoving] = useState('');
  useEffect(() => { void loadDatasets(); }, [team?.id]);
  const mayRemove = (d: Dataset) => d.layer !== 'gold' && !!role && iMay('dataset.remove', { own: d.owner.userId === me });
  return (
    <Card title="In your workspace">
      {problem ? <p role="alert" className="py-1 text-[13px] text-ink-2">The datasets can't be listed. {problem} <button className="cursor-pointer underline" onClick={() => void loadDatasets()}>Try again</button></p>
        : !list.length ? <p className="py-1 text-[13px] text-muted">{of ? 'Nothing is kept yet. Save an open source to the workspace, or promote a dashboard: the table behind it is listed here.' : 'Looking…'}</p> : (
          <div className="overflow-x-auto">
            <table aria-label="Datasets of the workspace" className="w-full text-[13px] tabular-nums [&_td]:py-2.5 [&_td]:pr-4 [&_th]:py-1 [&_th]:pr-4 [&_th]:font-medium">
              <thead className="text-left text-[12px] text-muted"><tr><th>Name</th><th>Layer</th><th>One row per</th><th>Read</th><th>Owner</th><th>Made from</th><th>Verified</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{list.map((d) => (
                <Fragment key={d.id}>
                  <tr data-dataset={d.id} data-layer={d.layer} className="border-t border-line align-top">
                    <td className="max-w-56"><button aria-expanded={shown === d.id} className="max-w-full cursor-pointer truncate text-left font-medium hover:underline hover:underline-offset-[3px]" title={d.name} onClick={() => setShown(shown === d.id ? '' : d.id)}>{d.name}</button></td>
                    <td><LayerBadge layer={d.layer} /></td>
                    <td className="font-mono text-[12px] text-ink-2">{d.grain.join(' + ') || <span className="font-sans text-muted">Not said</span>}</td>
                    <td className="whitespace-nowrap text-ink-2" title={`Changed here ${day(d.updatedAt)}`}>{day(d.readAt)}</td>
                    <td className="whitespace-nowrap text-ink-2">{d.owner.name}</td>
                    <td className="max-w-64 text-[12px] text-ink-2">{d.lineage.sources.map((x) => x.name).join(', ') || <span className="text-muted">One file</span>}{!!d.lineage.steps.length && <span className="block text-muted">{d.lineage.steps.length} {d.lineage.steps.length === 1 ? 'step' : 'steps'}</span>}</td>
                    <td className="whitespace-nowrap">{d.verified ? <span className="text-good">✓ Verified</span> : <span className="text-muted">No</span>}</td>
                    <td className="whitespace-nowrap py-1.5! text-right">{mayRemove(d) && <Button size="sm" variant="ghost" disabled={!!busy} aria-label={`Remove ${d.name}`} onClick={() => setRemoving(d.id)}>Remove</Button>}</td>
                  </tr>
                  {removing === d.id && <tr><td colSpan={8}><span role="alert" className="flex flex-wrap items-center gap-2 text-[13px]">Delete {d.name} and its file for everyone? What was made from it stays. <Button size="sm" variant="danger" disabled={!!busy} onClick={() => void run('dataset.remove', { dataset: d.id }).then(() => setRemoving(''))}>Delete it</Button><Button size="sm" variant="ghost" onClick={() => setRemoving('')}>Keep it</Button></span></td></tr>}
                  {shown === d.id && <tr><td colSpan={8} className="pb-4!"><Details dataset={d} /></td></tr>}
                </Fragment>
              ))}</tbody>
            </table>
          </div>
        )}
    </Card>
  );
}

function Details({ dataset: d }: { dataset: Dataset }) {
  return (
    <div className="border-l border-line pl-4 text-[13px] text-ink-2">
      <p>{LAYER_INFO[d.layer].about}.</p>
      {d.file && <p className="mt-1">{bytes(d.file.bytes)} compressed{d.file.pulled.totalRows ? `, the first rows of ${int(d.file.pulled.totalRows)}` : ''}. Columns: <span className="break-words font-mono text-[12px]">{d.file.columns.map((c) => c.name).join(', ')}</span></p>}
      {d.pipeline ? <><ol className="mt-2 list-decimal space-y-1 pl-5">{compilePipeline(d.pipeline).stages.map((x) => <li key={`${x.source} ${x.id}`}>{x.says}</li>)}</ol><PipelineSql pipeline={d.pipeline} /></>
        : <p className="mt-1 text-muted">{d.lineage.steps.length ? 'How it was put together is for its owner and Engineers.' : 'No cleaning or combining steps were recorded.'}</p>}
    </div>
  );
}
