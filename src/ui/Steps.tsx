// What is done to each source, and to the one table made of them, step by step, with a form for the next step.
import { useState, type ReactNode } from 'react';
import { silverColumns } from '../core/combine';
import { mayIdentify } from '../core/personal';
import { CAST_TYPES, compilePipeline, isPostJoin, LEFT_OUT, MAX_STEPS, stepWarning, type GoldColumn, type NewPostJoinStep, type NewStep, type OpenSource, type Pipeline, type Stage } from '../core/pipeline';
import { useSources } from '../app/sources';
import { iMay, useWorkspace } from '../app/person';
import { useApp } from '../app/store';
import { run } from '../tools';
import { SaveDialog } from './Datasets';
import { int } from './format';
import { PiiBadge } from './Personal';
import { Button, cx } from './primitives';
import { Options, PickColumns, rowsOf } from './Sources';
import { field } from './startStyle';
import { day } from './Trust';

/** @guide data 18 Clean a source, and keep it in the workspace
 * In [[Build]], [[Pipeline & Sources]] shows how the open data is made: each source, each source cleaned, and the one table made of them. Click any of them and the rows, the columns and the SQL under it are the ones at that place. [[Add a step]] reads a column as another type, renames it or leaves it out, keeps some of the rows, writes values another way, keeps one row for each key, or runs a query of your own. Each step is tried on the rows first and says how many went in and came out.
 *
 * Under a lookup you see how many rows found a match, and how often each key is there. Click [[No match]] or [[Repeated keys]] for just those rows. After the join, a step on the one table can keep some of its rows, choose its columns or trim spaces, and changes the dashboard at once.
 *
 * [[Save to workspace]] uploads one source, so that you can open it again in [[Explore]] under [[Data sources]], here or on another computer. It is kept as one of these:
 *
 * - **Raw:** the rows as they were read.
 * - **Silver:** the rows after your cleaning steps.
 * - **Gold:** the table behind a Data Product. It is listed by itself when a draft is made.
 *
 * Only you, the Engineers and the Owners can open raw and Silver. Viewers see Gold alone, and only once an Engineer has published it.
 */

/** One source with its steps, where they are added and taken back. `counts`: the rows after each step, by its id. */
export function SourceSteps({ source: x, after, at, onLook, children }: { source: OpenSource; after: (step: string) => { rowsIn?: number; rowsOut?: number }; /** The step whose rows are shown. */ at?: string; onLook: (step: string) => void; /** More to do with it. */ children?: ReactNode }) {
  const [adding, setAdding] = useState(false), [saving, setSaving] = useState(false);
  const busy = useSources((s) => !!s.busy), counts = useSources((s) => s.counts[x.id]), report = useApp((s) => s.combined?.report), known = useSources((s) => s.list.find((d) => d.id === x.datasetId));
  const saves = useWorkspace(() => iMay('dataset.register'));
  return (
    <div data-source={x.id}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-40 flex-1"><span className="block truncate text-[13px] font-medium" title={x.name}>{x.name}</span><span className={cx('block text-[12px] tabular-nums', x.pulled.totalRows ? 'text-warn' : 'text-muted')}>{rowsOf(x)} · {x.columns.length} columns{x.pulled.at ? ` · read ${day(x.pulled.at)}` : ''}{known && !x.steps.length ? ' · in the workspace' : ''}</span></span>
        {!adding && x.steps.length < MAX_STEPS && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAdding(true)}>Add a step</Button>}
        {saves && (!known || x.steps.length > 0) && <Button size="sm" disabled={busy} onClick={() => setSaving(true)}>Save to workspace</Button>}
      </div>
      {!!x.steps.length && (
        <ol aria-label={`Steps of ${x.name}`} className="mt-2 border-l border-line pl-3">{x.steps.map((step, i) => {
          const r = (counts ?? report)?.steps.find((c) => c.id === step.id), warning = r && stepWarning(r), { rowsIn, rowsOut } = r ?? after(step.id);
          return (
            <li key={step.id} data-step={step.op} className="flex min-h-8 items-center gap-3 text-[13px]">
              <span className="min-w-0 flex-1"><button aria-pressed={at === step.id} title="See the rows after this step" onClick={() => onLook(step.id)} className={cx('cursor-pointer text-left hover:underline hover:underline-offset-[3px]', at === step.id && 'font-medium text-accent')}>{i + 1}. {says(x, step.id)}</button>{step.by === 'user' && step.reason && <span className="block text-[12px] text-muted">{step.reason}</span>}{warning && <span className="ml-2 text-[12px] text-warn">{warning}</span>}</span>
              {rowsOut !== undefined && <span className="shrink-0 text-[12px] tabular-nums text-muted">{rowsIn === undefined || rowsIn === rowsOut ? `${int(rowsOut)} rows` : `${int(rowsIn)} → ${int(rowsOut)} rows`}</span>}
              <Button size="sm" variant="ghost" disabled={busy} aria-label={`Take back step ${i + 1}`} onClick={() => void run('source.dropStep', { source: x.id, step: step.id })}>Take back</Button>
            </li>
          );
        })}</ol>
      )}
      {!x.steps.length && !adding && <p className="mt-2 text-[12px] text-muted">No cleaning steps. Its rows are used as they were read.</p>}
      {children}
      {adding && <StepForm label={`A step for ${x.name}`} columns={silverColumns(x)} kinds={KINDS} onAdd={(step) => run('source.addStep', { source: x.id, step: step as NewStep })} onDone={() => setAdding(false)} />}
      {saving && <SaveDialog source={x} onClose={() => setSaving(false)} />}
    </div>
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

/** What can still be done to the one table, once its sources are together. */
const POST_KINDS: { op: NewPostJoinStep['op']; label: string }[] = [{ op: 'keepRows', label: 'Keep some rows' }, { op: 'trim', label: 'Choose its columns, or trim spaces' }];

/** The steps after the join. Each one makes the table again, so the dashboard has it at once. */
export function PostSteps({ stages, columns, after, at, onLook }: { stages: Stage[]; columns: GoldColumn[]; after: (step: string) => { rowsIn?: number; rowsOut?: number }; at?: string; onLook: (step: string) => void }) {
  const [adding, setAdding] = useState(false), busy = useSources((s) => !!s.busy), combined = useApp((s) => s.combined), open = useApp((s) => s.sources.length > 0);
  const post = new Set(combined?.pipeline.gold.steps.filter((x) => isPostJoin(x) && x.id !== LEFT_OUT).map((x) => x.id)), may = !!combined && open;
  return (
    <div data-gold-steps>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-40 flex-1 text-[13px] font-medium">One table</span>
        {may && !adding && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAdding(true)}>Add a step after the join</Button>}
      </div>
      {stages.length ? (
        <ol aria-label="Steps of the one table" className="mt-2 border-l border-line pl-3">{stages.map((x, i) => {
          const { rowsIn, rowsOut } = after(x.id);
          return (
            <li key={x.id} data-step={x.op} className="flex min-h-8 items-center gap-3 text-[13px]">
              <span className="min-w-0 flex-1"><button aria-pressed={at === x.id} title="See the rows after this step" onClick={() => onLook(x.id)} className={cx('cursor-pointer break-words text-left hover:underline hover:underline-offset-[3px]', at === x.id && 'font-medium text-accent')}>{i + 1}. {x.says}</button></span>
              {rowsOut !== undefined && <span className="shrink-0 text-[12px] tabular-nums text-muted">{rowsIn === undefined || rowsIn === rowsOut ? `${int(rowsOut)} rows` : `${int(rowsIn)} → ${int(rowsOut)} rows`}</span>}
              {may && post.has(x.id) && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Take back "${x.says}"`} onClick={() => void run('source.dropPostStep', { step: x.id })}>Take back</Button>}
            </li>
          );
        })}</ol>
      ) : <p className="mt-2 text-[12px] text-muted">Made of one source, with nothing done to it after.</p>}
      {adding && <StepForm label="A step for the one table" columns={columns} kinds={POST_KINDS} onAdd={(step) => run('source.addPostStep', { step: step as NewPostJoinStep })} onDone={() => setAdding(false)} />}
    </div>
  );
}

type Step = NewStep | NewPostJoinStep;
function StepForm({ label, columns, kinds, onAdd, onDone }: { label: string; columns: GoldColumn[]; kinds: { op: Step['op']; label: string }[]; onAdd: (step: Step) => Promise<{ ok: boolean }>; onDone: () => void }) {
  const names = columns.map((c) => c.name), [spaces, setSpaces] = useState<string[]>([]);
  const [op, setOp] = useState<Step['op']>(kinds[0].op), [column, setColumn] = useState(names[0]), [to, setTo] = useState(''), [from, setFrom] = useState(''), [type, setType] = useState<(typeof CAST_TYPES)[number]>('DATE');
  const [low, setLow] = useState(''), [high, setHigh] = useState(''), [keep, setKeep] = useState(''), [key, setKey] = useState<string[]>([]), [kept, setKept] = useState<string[]>(names), [latest, setLatest] = useState(names[0]), [sql, setSql] = useState('SELECT *\nFROM input\nWHERE ');
  const busy = useSources((s) => !!s.busy), kind = columns.find((c) => c.name === column)?.type ?? '', text = !/INT|DOUBLE|FLOAT|DECIMAL|DATE|TIMESTAMP|BOOLEAN/.test(kind), numeric = /INT|DOUBLE|FLOAT|DECIMAL/.test(kind);
  const bound = (v: string) => (numeric ? Number(v) : v);
  const step = ((): Step | null => {
    if (op === 'trim') {
      const select = names.filter((n) => kept.includes(n)), dropped = select.length !== names.length;
      return (dropped && select.length) || spaces.length ? { op, ...(dropped ? { select } : {}), ...(spaces.length ? { trimSpaces: spaces } : {}) } : null;
    }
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
    <form aria-label={label} className="mt-3 rounded-lg border border-line px-3 py-3" onSubmit={(e) => { e.preventDefault(); if (step) void onAdd(step).then((r) => { if (r.ok) onDone(); }); }}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-52 flex-1 text-[12px] text-ink-2">Step<select value={op} onChange={(e) => { const next = e.target.value as Step['op']; setOp(next); if (next === 'trim') setKept(names); }} className={cx(field, 'mt-1 cursor-pointer')}>{kinds.map((k) => <option key={k.op} value={k.op}>{k.label}</option>)}</select></label>
        {op !== 'dedupe' && op !== 'sql' && op !== 'trim' && <label className="min-w-36 flex-1 text-[12px] text-ink-2">Column<select value={column} onChange={(e) => setColumn(e.target.value)} className={cx(field, 'mt-1 cursor-pointer')}><Options of={names} /></select></label>}
        {op === 'cast' && <label className="min-w-36 flex-1 text-[12px] text-ink-2">As<select value={type} onChange={(e) => setType(e.target.value as typeof type)} className={cx(field, 'mt-1 cursor-pointer')}>{CAST_TYPES.map((t) => <option key={t} value={t}>{TYPES[t]}</option>)}</select></label>}
        {op === 'rename' && input('New name', to, setTo)}
        {op === 'mapValues' && <>{input('Where it says', from, setFrom)}{input('Write', to, setTo)}</>}
        {op === 'keepRows' && (kind === 'BOOLEAN' ? <label className="min-w-36 flex-1 text-[12px] text-ink-2">Is<select value={keep || 'true'} onChange={(e) => setKeep(e.target.value)} className={cx(field, 'mt-1 cursor-pointer')}><option value="true">Yes</option><option value="false">No</option></select></label>
          : text ? input('Is one of, with commas between', keep, setKeep) : <>{input('From', low, setLow, numeric ? { inputMode: 'decimal' } : { type: 'date' })}{input('To', high, setHigh, numeric ? { inputMode: 'decimal' } : { type: 'date' })}</>)}
      </div>
      {op === 'dedupe' && <div className="mt-3 flex flex-wrap gap-4"><PickColumns label="One row for each" of={names} value={key} onChange={setKey} /><label className="min-w-36 text-[12px] text-ink-2">Keep the latest by<select value={latest} onChange={(e) => setLatest(e.target.value)} className={cx(field, 'mt-1 cursor-pointer')}><Options of={names} /></select></label></div>}
      {op === 'trim' && <div className="mt-3 space-y-3"><KeepColumns columns={columns} value={kept} onChange={setKept} /><PickColumns label="Trim spaces at both ends of" of={columns.filter((c) => c.type === 'VARCHAR' && kept.includes(c.name)).map((c) => c.name)} value={spaces} onChange={setSpaces} /></div>}
      {op === 'sql' && <label className="mt-3 block text-[12px] text-ink-2">One SELECT that reads <code className="font-mono">input</code>, the rows of the step before, and gives back every column<textarea value={sql} onChange={(e) => setSql(e.target.value)} rows={4} spellCheck={false} className={cx(field, 'mt-1 h-auto! py-2 font-mono text-[12px]!')} /></label>}
      <div className="mt-3 flex gap-2"><Button size="sm" variant="primary" type="submit" disabled={busy || !step}>Add the step</Button><Button size="sm" variant="ghost" type="button" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

/** Every column of the combined table, ticked to keep it. Unticking one leaves it out. */
export function KeepColumns({ columns, value, onChange }: { columns: readonly GoldColumn[]; value: readonly string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend className="text-[12px] text-ink-2">Keep columns <span className="font-normal text-muted">{value.length} of {columns.length}</span></legend>
      <ul aria-label="Keep columns" className="mt-1.5 max-h-64 overflow-y-auto">{columns.map((c) => {
        const on = value.includes(c.name), pii = !!(c.personal || mayIdentify({ name: c.name }));
        return (
          <li key={c.name} className="min-h-7 text-[12px]">
            <label className="flex min-h-7 cursor-pointer items-center gap-2">
              <input type="checkbox" checked={on} disabled={on && value.length === 1} onChange={(e) => onChange(e.target.checked ? [...value, c.name] : value.filter((n) => n !== c.name))} className="accent-[var(--color-button)]" />
              <span className="font-mono">{c.name}</span>
              {pii && <PiiBadge why="about one person" />}
            </label>
          </li>
        );
      })}</ul>
    </fieldset>
  );
}
