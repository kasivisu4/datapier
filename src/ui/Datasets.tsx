// The workspace's datasets in Build: the list, how each was made, and saving an open source among them.
import { Fragment, useEffect, useState } from 'react';
import { silverColumns } from '../core/combine';
import { compilePipeline, type OpenSource, type Pipeline } from '../core/pipeline';
import { LAYER_INFO, type Dataset } from '../core/registry';
import { loadDatasets, useSources, whyAlone } from '../app/sources';
import { iMay, roleIn, useAccount, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { LOCAL } from '../app/workspace';
import { run } from '../tools';
import { Dialog } from './Dialog';
import { bytes, int } from './format';
import { PiiBadge } from './Personal';
import { Button } from './primitives';
import { LayerBadge, PickColumns } from './Sources';
import { field, fieldLabel } from './startStyle';
import { day } from './Trust';
import { Problem } from './Welcome';

/** The SQL each step compiles to, for who wants to check it. */
export function PipelineSql({ pipeline }: { pipeline: Pipeline }) {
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

export function SaveDialog({ source: x, onClose }: { source: OpenSource; onClose: () => void }) {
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

export function Registry() {
  const { list, problem, of, busy } = useSources(), team = useWorkspace((s) => s.current), me = useAccount((s) => s.user?.id), role = useWorkspace(roleIn);
  const beside = useApp((s) => !!s.profile && !whyAlone(s)), open = useApp((s) => s.sources).map((x) => x.datasetId);
  const [shown, setShown] = useState(''), [removing, setRemoving] = useState('');
  useEffect(() => { void loadDatasets(); }, [team?.id]);
  const mayRemove = (d: Dataset) => d.layer !== 'gold' && !!role && iMay('dataset.remove', { own: d.owner.userId === me });
  return (
    <>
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
                    <td className="whitespace-nowrap py-1.5! text-right">{(d.file || d.snapshot) && <Button size="sm" disabled={!!busy || open.includes(d.id)} aria-label={`Open ${d.name}`} title="Open it in Explore" onClick={() => void run('source.open', { dataset: d.id })}>{beside ? 'Add' : 'Open'}</Button>}{mayRemove(d) && <Button size="sm" variant="ghost" disabled={!!busy} aria-label={`Remove ${d.name}`} onClick={() => setRemoving(d.id)}>Remove</Button>}</td>
                  </tr>
                  {removing === d.id && <tr><td colSpan={8}><span role="alert" className="flex flex-wrap items-center gap-2 text-[13px]">Delete {d.name} and its file for everyone? What was made from it stays. <Button size="sm" variant="danger" disabled={!!busy} onClick={() => void run('dataset.remove', { dataset: d.id }).then(() => setRemoving(''))}>Delete it</Button><Button size="sm" variant="ghost" onClick={() => setRemoving('')}>Keep it</Button></span></td></tr>}
                  {shown === d.id && <tr><td colSpan={8} className="pb-4!"><Details dataset={d} /></td></tr>}
                </Fragment>
              ))}</tbody>
            </table>
          </div>
        )}
    </>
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
