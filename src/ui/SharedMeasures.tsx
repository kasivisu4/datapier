// The workspace's shared measures, in Build under Review: the list, which ones this dashboard uses, and defining one.
import { useEffect, useState } from 'react';
import { useApp } from '../app/store';
import { iMay, useWorkspace } from '../app/person';
import { loadMeasures, tryMeasure, useMeasures } from '../app/measures';
import { mayIdentify } from '../core/personal';
import { kindOf } from '../core/pack';
import { readable } from '../core/number';
import { AGGREGATE_WORDS, formulaProblem, formulaWords, isBehind, MAX_MEASURE_NAME, MEASURE_AGGREGATES, MEASURE_UNITS, usedByWords, type MeasureAggregate, type MeasurePart, type MeasureSpec, type SharedMeasure } from '../core/sharedMeasures';
import type { ColumnProfile } from '../core/types';
import { run } from '../tools';
import { Dialog } from './Dialog';
import { field, fieldLabel } from './startStyle';
import { Fold } from './Fold';
import { Button } from './primitives';
import { Problem, useAct } from './Welcome';

/** @guide workspace 45 Shared measures
 * A number that several teams report, such as a late rate, should be worked out the same way everywhere. In [[Build]], under **Shared measures**, an Engineer clicks [[Define a measure]] and says what to count, sum or average, and what to divide it by. Everyone in the workspace can then click [[Use here]] on their own dashboard: the measure is among the headline numbers, and charts and questions can use it by its name.
 *
 * It names columns, so it works on any data that has them. It never holds a row of the data.
 *
 * Before someone changes or deletes a measure, DataPier names the Data Products that use it. Each version and dashboard keeps the measure as it was when it was taken, so a published number never changes by itself. Where a newer one is on the list, [[Take the newer one]] says so.
 */

const UNIT_WORDS = { number: 'A number', count: 'A count', '%': 'A percentage' } as const;

export function SharedMeasures() {
  const workspace = useWorkspace((s) => s.current?.id), list = useMeasures((s) => s.list), problem = useMeasures((s) => s.problem);
  const used = useApp((s) => s.history.present.brief.measures), published = useApp((s) => s.product?.kind === 'published');
  const [open, setOpen] = useState<SharedMeasure | 'new' | null>(null), [removing, setRemoving] = useState<SharedMeasure | null>(null), { busy, error, act } = useAct();
  useEffect(() => { void loadMeasures(); }, [workspace]);
  if (!workspace && !used?.length) return null;
  const may = iMay('measure.manage'), here = used ?? [], gone = here.filter((u) => !list.some((m) => m.id === u.id)), behind = here.filter((u) => { const m = list.find((x) => x.id === u.id); return !!m && isBehind(u, m); }).length;
  return (
    <Fold label="Shared measures" tone={problem ? 'bad' : behind ? 'warn' : undefined} says={problem ? "Couldn't be read" : behind ? `${behind} changed since` : !list.length && !here.length ? 'None yet' : `${here.length} used here${list.length ? ` · ${list.length} on the list` : ''}`} at={!!behind || !!problem}>
      {may && <div className="mb-3"><Button size="sm" onClick={() => setOpen('new')}>Define a measure</Button></div>}
      {!list.length && !gone.length && <p className="text-[12px] text-muted">{may ? 'None yet. Define a number once, and use it in every Data Product.' : 'None yet. An Engineer of your workspace can define one.'}</p>}
      <ul className="[&>li:first-child]:border-t-0 [&>li:first-child]:pt-0">
        {list.map((m) => {
          const mine = here.find((u) => u.id === m.id), behind = !!mine && isBehind(mine, m);
          return (
            <li key={m.id} data-measure={m.name} className="flex flex-wrap items-start gap-3 border-t border-line py-2.5">
              <div className="min-w-0 flex-1 text-[12px] text-muted">
                <p className="text-[13px] text-ink">{m.name}{mine && <span data-used className="ml-2 text-[12px] text-good">✓ Used here</span>}</p>
                <p className="mt-0.5 break-words">{formulaWords(m)}</p>
                {m.about && <p className="mt-0.5 break-words text-ink-2">{m.about}</p>}
                <p data-used-by className="mt-0.5 break-words">{usedByWords(m.usedBy)}</p>
                {behind && <p data-behind className="mt-0.5 text-warn">It was changed since. Here it is still: {formulaWords(mine)}</p>}
              </div>
              <span className="flex flex-wrap gap-1.5">
                {!published && (behind || !mine) && <Button size="sm" disabled={busy} aria-label={`${behind ? 'Take the newer one of' : 'Use'} ${m.name}`} onClick={() => void act(() => run('measure.use', { measure: m.id }))}>{behind ? 'Take the newer one' : 'Use here'}</Button>}
                {!published && mine && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Stop using ${m.name}`} onClick={() => void act(() => run('measure.drop', { measure: m.id }))}>Stop using</Button>}
                {may && <><Button size="sm" variant="ghost" aria-label={`Change ${m.name}`} onClick={() => setOpen(m)}>Change</Button><Button size="sm" variant="ghost" aria-label={`Delete ${m.name}`} onClick={() => setRemoving(m)}>Delete</Button></>}
              </span>
            </li>
          );
        })}
        {gone.map((m) => (
          <li key={m.id} data-measure={m.name} className="flex flex-wrap items-start gap-3 border-t border-line py-2.5">
            <div className="min-w-0 flex-1 text-[12px] text-muted"><p className="text-[13px] text-ink">{m.name}<span data-used className="ml-2 text-[12px] text-good">✓ Used here</span></p><p className="mt-0.5 break-words">{formulaWords(m)}</p><p className="mt-0.5">It isn't on the list of this workspace.</p></div>
            {!published && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Stop using ${m.name}`} onClick={() => void act(() => run('measure.drop', { measure: m.id }))}>Stop using</Button>}
          </li>
        ))}
      </ul>
      {(error || problem) && <Problem>{error || problem}</Problem>}
      {open && <MeasureDialog key={open === 'new' ? 'new' : open.id} was={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
      {removing && <RemoveDialog id={removing.id} onClose={() => setRemoving(null)} />}
    </Fold>
  );
}

/** Which Data Products use it, before anything happens to it. */
function UsedBy({ measure, removing }: { measure: SharedMeasure; removing?: boolean }) {
  if (!measure.usedBy.length) return removing ? <p className="mt-3 text-[13px]">No Data Product uses it.</p> : null;
  return (
    <div role="alert" data-warned className="mt-4 rounded-lg border border-line bg-warn-soft px-3 py-2.5 text-[13px]">
      <p className="font-medium text-warn">{measure.usedBy.length === 1 ? 'A Data Product uses' : `${measure.usedBy.length} Data Products use`} this measure</p>
      <ul className="mt-1.5 space-y-0.5">
        {measure.usedBy.map((u) => <li key={u.productId} className="break-words">{u.title}<span className="text-muted"> · {[u.published && `version ${u.published.version}, published`, u.draft && `the draft of version ${u.draft.version}`].filter(Boolean).join(' and ')}</span></li>)}
      </ul>
      <p className="mt-1.5 text-[12px] text-ink-2">They keep the measure as it is now{removing ? '.' : ', until someone takes the new one in a draft.'}</p>
    </div>
  );
}

function RemoveDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const measure = useMeasures((s) => s.list.find((m) => m.id === id)), { busy, error, act } = useAct();
  if (!measure) return null;
  const remove = () => act(() => run('measure.delete', { measure: id, warned: measure.usedBy.map((u) => u.productId) })).then((ok) => { if (ok) onClose(); });
  return (
    <Dialog title={`Delete “${measure.name}”?`} busy={busy} onClose={onClose} actions={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button variant="danger" disabled={busy} onClick={() => void remove()}>Delete the measure</Button></>}>
      <UsedBy measure={measure} removing />
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}

interface Part { aggregate: MeasureAggregate; column: string; where: string; is: string }
const partOf = (p?: MeasurePart): Part => ({ aggregate: p?.aggregate ?? 'count', column: p?.column ?? '', where: p?.where?.column ?? '', is: p?.where?.is.join('\n') ?? '' });
const toPart = (p: Part): MeasurePart => ({ aggregate: p.aggregate, ...(p.aggregate !== 'count' && p.column ? { column: p.column } : {}), ...(p.where ? { where: { column: p.where, is: p.is.split('\n').map((x) => x.trim()).filter(Boolean) } } : {}) });

function PartFields({ name, part, columns, onChange }: { name: string; part: Part; columns: ColumnProfile[]; onChange: (p: Part) => void }) {
  const set = (p: Partial<Part>) => onChange({ ...part, ...p });
  const options = (now: string, fits: (c: ColumnProfile) => boolean) => { const l = columns.filter(fits).map((c) => c.name); return now && !l.includes(now) ? [now, ...l] : l; };
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <select aria-label={`${name}: how`} className={field} value={part.aggregate} onChange={(e) => set({ aggregate: e.target.value as MeasureAggregate })}>{MEASURE_AGGREGATES.map((a) => <option key={a} value={a}>{AGGREGATE_WORDS[a]}</option>)}</select>
      {part.aggregate !== 'count' && <select aria-label={`${name}: of which column`} className={field} value={part.column} onChange={(e) => set({ column: e.target.value })}><option value="">Choose a column</option>{options(part.column, (c) => part.aggregate === 'distinct' || kindOf(c.type) === 'number').map((c) => <option key={c}>{c}</option>)}</select>}
      <select aria-label={`${name}: only rows where`} className={`${field} sm:col-start-1`} value={part.where} onChange={(e) => set({ where: e.target.value })}><option value="">Every row</option>{options(part.where, (c) => kindOf(c.type) !== 'date' && !mayIdentify(c)).map((c) => <option key={c} value={c}>Only where {c} is…</option>)}</select>
      {part.where && <textarea aria-label={`${name}: values that count`} placeholder="One value on each line" rows={2} className={`${field} h-auto! py-1.5`} value={part.is} onChange={(e) => set({ is: e.target.value })} />}
    </div>
  );
}

function MeasureDialog({ was, onClose }: { was?: SharedMeasure; onClose: () => void }) {
  // As it is on the list now: a save that was refused reads it again, with who uses it.
  const now = useMeasures((s) => s.list.find((m) => m.id === was?.id)) ?? was, columns = useApp((s) => s.profile?.columns ?? []), { busy, error, act } = useAct();
  const [name, setName] = useState(was?.name ?? ''), [about, setAbout] = useState(was?.about ?? ''), [unit, setUnit] = useState(was?.unit ?? 'number');
  const [top, setTop] = useState(partOf(was?.formula.top)), [per, setPer] = useState<Part | null>(was?.formula.per ? partOf(was.formula.per) : null), [value, setValue] = useState('');
  const spec: MeasureSpec = { name: name.trim(), unit, ...(about.trim() ? { about: about.trim() } : {}), formula: { top: toPart(top), ...(per ? { per: toPart(per) } : {}) } }, problem = formulaProblem(spec), key = JSON.stringify([spec.formula, unit]);
  useEffect(() => {
    if (problem) { setValue(''); return; }
    let alive = true;
    const wait = setTimeout(() => void tryMeasure({ ...spec, name: 'Preview' }).then((v) => { if (alive) setValue(`On this data: ${v === null ? 'nothing' : `${readable(v)}${unit === '%' ? '%' : ''}`}`); }, (e: Error) => { if (alive) setValue(e.message); }), 300);
    return () => { alive = false; clearTimeout(wait); };
  }, [key, problem]);
  const save = () => act(() => run('measure.define', { ...(was ? { id: was.id, warned: now!.usedBy.map((u) => u.productId) } : {}), measure: spec })).then((ok) => { if (ok) onClose(); });
  return (
    <Dialog wide title={was ? `Change “${was.name}”` : 'Define a measure'} busy={busy} onClose={onClose} actions={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !name.trim() || !!problem} onClick={() => void save()}>{busy ? 'Saving…' : now?.usedBy.length ? 'Save the change anyway' : was ? 'Save the change' : 'Define it'}</Button></>}>
      {now && <UsedBy measure={now} />}
      <div className="mt-4 space-y-4 text-[13px]">
        <label className={fieldLabel}>Name<input autoFocus maxLength={MAX_MEASURE_NAME} value={name} onChange={(e) => setName(e.target.value)} placeholder="Late rate" className={`${field} mt-1.5 font-normal`} /></label>
        <div><p className={fieldLabel}>What it counts or adds up</p><PartFields name="Measure" part={top} columns={columns} onChange={setTop} /></div>
        <div>
          <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={!!per} onChange={(e) => { setPer(e.target.checked ? partOf() : null); if (!e.target.checked && unit === '%') setUnit('number'); }} />Divide by</label>
          {per && <div className="mt-1.5"><PartFields name="Divide by" part={per} columns={columns} onChange={setPer} /></div>}
        </div>
        <label className={fieldLabel}>Shown as<select className={`${field} mt-1.5 font-normal`} value={unit} onChange={(e) => setUnit(e.target.value as MeasureSpec['unit'])}>{MEASURE_UNITS.filter((u) => u !== '%' || per).map((u) => <option key={u} value={u}>{UNIT_WORDS[u]}</option>)}</select></label>
        <label className={fieldLabel}>What it means<input maxLength={500} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Optional, for whoever reads it" className={`${field} mt-1.5 font-normal`} /></label>
        <p data-try aria-live="polite" className="min-h-5 text-[12px] text-muted">{problem ?? value}</p>
      </div>
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}
