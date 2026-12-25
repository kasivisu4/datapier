// Reviewing the suggested filters, in their place in the rail: confirm, rename, change, remove or add one, and save a grouping
// a model proposes to the Brief. Each decision is one Tool call and one step to undo.
import { useState } from 'react';
import { columnLabel, defined, MAX_KEPT, MAX_NAME, presetFits, presetOf, review, type FilterPreset, type PresetFilter, type SavedPreset, type SavedPresets } from '../core/filterPresets';
import { filterColumn, type Filter } from '../core/filter';
import type { SuggestionContext } from '../core/suggestedFilters';
import { controlsFor } from '../core/filterControls';
import { MAX_GROUPINGS, withGrouping, withoutGrouping, type GroupingFound } from '../core/groupings';
import { run } from '../tools';
import { Icon } from './icons';
import { Button, cx } from './primitives';
import { useSavedPresets, type Presets } from './usePresets';

const quiet = 'cursor-pointer text-[12px] text-ink-2 hover:text-ink hover:underline hover:underline-offset-2';
const box = 'h-7 w-full min-w-0 rounded-md border border-line bg-transparent px-2 text-[12px] outline-none focus:border-select';

/** What the dashboard is filtered by now, as the start of a new preset. Only what a preset can hold. */
const fromFilters = (filters: readonly Filter[], ctx: SuggestionContext): PresetFilter[] => filters.flatMap((f) => {
  if (f.drop?.length || f.contains || f.missing) return [];
  try {
    return [{ column: filterColumn(f, ctx.brief), ...(f.keep?.length ? { keep: f.keep.map(String) } : {}), ...(f.min !== undefined ? { min: String(f.min) } : {}), ...(f.max !== undefined ? { max: String(f.max) } : {}), ...(f.label ? { label: f.label } : {}) }];
  } catch { return []; }
});

export function PresetReview({ of, context, filters, onDone }: { of: Presets; context: SuggestionContext; filters: readonly Filter[]; onDone: () => void }) {
  const saved = useSavedPresets();
  const [editing, setEditing] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const save = async (next: SavedPresets) => {
    const r = await run('layout.presets', next);
    setProblem(r.ok ? '' : r.error);
    return r.ok;
  };
  const kept = saved.kept.map((p) => presetOf(p, context));
  const start = fromFilters(filters, context);
  const full = saved.kept.length >= MAX_KEPT;
  const editor = (was: FilterPreset | null, from: SavedPreset) => (
    <Editor from={from} context={context} of={of} onCancel={() => { setEditing(null); setProblem(''); }} onSave={async (next) => { if (await save(review.edit(saved, was, next))) setEditing(null); }} />
  );
  const row = (p: FilterPreset, on: boolean) => (
    <li key={p.id} className={cx('rounded-lg border px-2.5 py-1.5', on ? 'border-edge' : 'border-dashed border-line')}>
      {editing === p.id ? editor(p, p) : (
        <>
          <span className="block text-[13px] font-medium leading-[18px]">{p.name}</span>
          <span className="mt-0.5 line-clamp-3 text-[11px] leading-[14px] text-muted" title={p.detail}>{on && !presetFits(p, context) ? 'Not shown: this data lacks a column it filters by' : p.preview}</span>
          <span className="mt-1 flex items-center gap-3">
            <button aria-pressed={on} aria-label={`${on ? 'Confirmed' : 'Confirm'}: ${p.name}`} title={on ? 'Readers see it. Click to make it a suggestion again' : 'Offer it to readers'} disabled={!on && full} className={cx(quiet, 'mr-auto disabled:opacity-50', on && 'font-medium text-ink')} onClick={() => void save(on ? review.unconfirm(saved, p.id) : review.confirm(saved, p))}>{on ? '✓ Confirmed' : 'Confirm'}</button>
            <button aria-label={`Edit ${p.name}`} title="Rename it or change its filters" className="cursor-pointer text-muted hover:text-ink" onClick={() => { setProblem(''); setEditing(p.id); }}><Icon name="edit" size={13} /></button>
            <button aria-label={`Remove ${p.name}`} title="Don't suggest it again" className="cursor-pointer text-muted hover:text-ink" onClick={() => void save(review.remove(saved, p))}><Icon name="bin" size={13} /></button>
          </span>
        </>
      )}
    </li>
  );
  return (
    <section aria-label="Review suggestions">
      <div className="mb-2 flex items-center gap-3">
        <h3 className="mr-auto text-[12px] font-medium text-ink-2">Review suggestions</h3>
        <button className={quiet} onClick={onDone}>Done</button>
      </div>
      <p className="mb-2 text-[11px] leading-[14px] text-muted">{saved.kept.length ? 'Readers see only the confirmed ones.' : 'Readers see all of these until you confirm one.'}</p>
      <ul className="space-y-1.5">
        {kept.map((p) => row(p, true))}
        {of.waiting.map((p) => row(p, false))}
        {editing === '' && <li className="rounded-lg border border-edge px-2.5 py-1.5">{editor(null, { name: '', filters: start })}</li>}
      </ul>
      {problem && <p role="alert" className="mt-2 text-[12px] text-bad">{problem}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        {editing !== '' && !full && <button className={quiet} title={start.length ? 'Starts from the filters in use' : undefined} onClick={() => { setProblem(''); setEditing(''); }}>Add one</button>}
        {of.waiting.length > 1 && saved.kept.length + of.waiting.length <= MAX_KEPT && <button className={quiet} onClick={() => void save(of.waiting.reduce(review.confirm, saved))}>Confirm all</button>}
        {saved.removed.length > 0 && <button className={quiet} title={saved.removed.map((r) => r.name).join('\n')} onClick={() => void save({ ...saved, removed: [] })}>Bring back {saved.removed.length} removed</button>}
      </div>
      <Groupings list={of.groupings} context={context} />
    </section>
  );
}

const FROM = { pack: 'From the data pack', saved: 'Saved in the Brief', model: 'Proposed by the model' } as const;

/** The groups suggestions are made from, and where each comes from. A model's become part of the Brief when someone saves them. */
function Groupings({ list, context }: { list: GroupingFound[]; context: SuggestionContext }) {
  const [problem, setProblem] = useState('');
  const saved = context.brief.groupings ?? [];
  if (!list.length) return null;
  const save = async (groupings: typeof saved) => { const r = await run('brief.groupings', { groupings }); setProblem(r.ok ? '' : r.error); };
  return (
    <section aria-label="Groups" className="mt-3 border-t border-line pt-3">
      <h3 className="mb-1.5 text-[12px] font-medium text-ink-2">Groups</h3>
      <ul className="space-y-1.5">
        {list.map((g) => {
          const label = `${g.name} (${columnLabel(context.brief, g.column)})`;
          return (
            <li key={`${g.column} ${g.name}`} className={cx('rounded-lg border px-2.5 py-1.5', g.from === 'model' ? 'border-dashed border-line' : 'border-edge')}>
              <span className="block text-[13px] font-medium leading-[18px]">{label}</span>
              <span className="mt-0.5 line-clamp-3 text-[11px] leading-[14px] text-muted" title={g.groups.map((x) => `${x.name}: ${x.keep.join(', ')}`).join('\n')}>{g.groups.map((x) => x.name).join(', ')}</span>
              <span className="mt-1 flex items-center gap-3 text-[11px] text-muted">
                <span className="mr-auto">{FROM[g.from]}</span>
                {g.from === 'model' && <button className={quiet} aria-label={`Save to the Brief: ${label}`} title="Make suggestions from it, with or without a model" disabled={saved.length >= MAX_GROUPINGS} onClick={() => void save(withGrouping(saved, { column: g.column, name: g.name, groups: g.groups.map((x) => ({ name: x.name, values: x.keep })) }))}>Save to the Brief</button>}
                {g.from === 'saved' && <button className={quiet} aria-label={`Remove ${label}`} onClick={() => void save(withoutGrouping(saved, g))}>Remove</button>}
              </span>
            </li>
          );
        })}
      </ul>
      {problem && <p role="alert" className="mt-2 text-[12px] text-bad">{problem}</p>}
    </section>
  );
}

function Editor({ from, context, of, onSave, onCancel }: { from: SavedPreset; context: SuggestionContext; of: Presets; onSave: (next: SavedPreset) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(from.name);
  const [parts, setParts] = useState<PresetFilter[]>(from.filters);
  const [saving, setSaving] = useState(false);
  const definitions = defined(context);
  const columns = context.columns.filter((c) => { const k = controlsFor(context.fields[c.name])[0]; return k && k !== 'search'; }).map((c) => c.name);
  const label = (c: string) => definitions.find((d) => d.filter.column === c)?.name ?? columnLabel(context.brief, c);
  const change = (i: number, next: PresetFilter | null) => setParts(parts.flatMap((p, j) => (j !== i ? [p] : next ? [next] : [])));
  const fresh = (column: string): PresetFilter => definitions.find((d) => d.filter.column === column)?.filter ?? { column };
  const left = [...definitions.map((d) => d.filter.column), ...columns].filter((c) => !parts.some((p) => p.column === c));
  const whole = (p: PresetFilter) => !!p.keep?.length || !!p.min || !!p.max;
  const ready = !!name.trim() && parts.length >= 2 && parts.every(whole);
  const save = async () => { setSaving(true); await onSave({ name: name.trim(), filters: parts }); setSaving(false); };
  return (
    <form className="space-y-2 py-1" onSubmit={(e) => { e.preventDefault(); if (ready && !saving) void save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}>
      <input autoFocus aria-label="Name" placeholder="Name" maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} className={cx(box, 'font-medium')} />
      {parts.map((p, i) => (
        <fieldset key={p.column} aria-label={label(p.column)} className="min-w-0 space-y-1 border-t border-line pt-1.5">
          <div className="flex items-center gap-1.5">
            <select aria-label="Column" value={p.column} onChange={(e) => change(i, fresh(e.target.value))} className="h-6 w-0 min-w-0 flex-1 cursor-pointer rounded border border-line bg-panel px-1 text-[12px]">
              {[p.column, ...left].map((c) => <option key={c} value={c}>{label(c)}</option>)}
            </select>
            <button type="button" aria-label={`Leave out ${label(p.column)}`} className="cursor-pointer text-[12px] text-muted hover:text-ink" onClick={() => change(i, null)}>✕</button>
          </div>
          <Part part={p} context={context} of={of} onChange={(next) => change(i, next)} />
        </fieldset>
      ))}
      <div className="flex items-center gap-2">
        {left.length > 0 && parts.length < 6 && <button type="button" className={cx(quiet, 'mr-auto whitespace-nowrap')} onClick={() => setParts([...parts, fresh(left[0])])}>Add filter</button>}
        <Button type="button" size="sm" variant="ghost" className="ml-auto px-1" onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="sm" variant="primary" disabled={!ready || saving} title={ready ? undefined : 'It needs a name and two filters or more'}>Save</Button>
      </div>
    </form>
  );
}

/** One filter of a preset: its values to tick, or its two ends. A changed list loses the name its group had. */
function Part({ part, context, of, onChange }: { part: PresetFilter; context: SuggestionContext; of: Presets; onChange: (next: PresetFilter) => void }) {
  const { column } = part, type = context.fields[column]?.type;
  const definition = defined(context).find((d) => d.filter.column === column);
  if (definition) return <p className="text-[11px] leading-[14px] text-muted">{definition.means}</p>;
  if (type === 'time' || type === 'number') {
    const end = (at: 'min' | 'max') => (
      <input
        aria-label={`${columnLabel(context.brief, column)}, ${at === 'min' ? 'from' : 'to'}`} type={type === 'time' ? 'date' : 'text'} inputMode={type === 'time' ? undefined : 'decimal'} placeholder={at === 'min' ? 'Lowest' : 'Highest'} value={part[at] ?? ''}
        onChange={(e) => { const { [at]: _, label: __, ...rest } = part; onChange(e.target.value.trim() ? { ...rest, [at]: e.target.value.trim() } : rest); }}
        className={cx(box, 'w-0 flex-1 px-1.5 tabular-nums [&::-webkit-calendar-picker-indicator]:hidden')}
      />
    );
    // Two whole dates don't fit side by side in the rail.
    return type === 'time'
      ? <div className="space-y-1 text-[12px] text-muted">{(['min', 'max'] as const).map((at) => <div key={at} className="flex items-center gap-1.5"><span className="w-8">{at === 'min' ? 'From' : 'To'}</span>{end(at)}</div>)}</div>
      : <div className="flex items-center gap-1 text-[12px] text-muted">{end('min')}<span aria-hidden>–</span>{end('max')}</div>;
  }
  const known = of.facts[column]?.values?.map((x) => x.v) ?? context.columns.find((c) => c.name === column)?.top?.map((x) => x.value) ?? [];
  const keep = part.keep ?? [], values = [...keep.filter((v) => !known.includes(v)), ...known];
  return (
    <ul className="max-h-36 overflow-y-auto rounded-md border border-line py-0.5">
      {values.map((v) => (
        <li key={v}>
          <label className="flex cursor-pointer items-center gap-2 px-2 py-0.5 text-[12px] hover:bg-wash">
            <input type="checkbox" className="accent-ink" checked={keep.includes(v)} onChange={() => onChange({ column, keep: keep.includes(v) ? keep.filter((x) => x !== v) : [...keep, v] })} />
            <span className="truncate" title={v}>{v || 'Blank'}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** Opens the review. It says when some wait for a decision. */
export const ReviewButton = ({ of, onOpen }: { of: Presets; onOpen: () => void }) => {
  const saved = useSavedPresets(), n = saved.kept.length ? of.waiting.length : 0;
  return <button className={quiet} title="Confirm, rename, change, remove or add suggested filters" onClick={onOpen}>Review suggestions{n > 0 && <span className="text-muted"> ({n} more)</span>}</button>;
};
