// The data contract in Build, under Review: what the Data Product's data has to be like, whether this data keeps it, and
// setting it.
import { useState } from 'react';
import { contractFromData, useContract } from '../app/contracts';
import { iMay } from '../app/person';
import { useApp } from '../app/store';
import { contractWords, kindIn, KIND_WORDS, type Contract, type ContractKind } from '../core/contract';
import { run } from '../tools';
import { Dialog } from './Dialog';
import { Fold } from './Fold';
import { Button, cx } from './primitives';
import { field } from './startStyle';
import { day } from './Trust';
import { Problem, useAct } from './Welcome';

/** @guide products 23 The data contract
 * A **data contract** says what the data of a Data Product has to be like, now and in every next version. An Engineer sets it in [[Build]], under **Data contract**. [[Suggest one from this data]] fills it in, to correct:
 *
 * - **Columns:** which ones, what kind each is, and how much of it may be missing.
 * - **Key:** the columns that are different on every row, such as a ticket's ID.
 * - **Rows:** the least and the most there should be.
 * - **Freshness:** how many days the data stays current, by the newest date in a column or by when it was read.
 *
 * It is checked when the data is refreshed, when a draft is submitted, and again when it is published. Each break is an error under [Flags](products#flags), so the version can't be published until the data is fixed, the contract is corrected, or an Owner overrides it with a note.
 *
 * It holds names and limits, never a value from the data.
 */

export function DataContract() {
  const { of, held, broken, problem } = useContract(), product = useApp((s) => s.product), [open, setOpen] = useState(false), { busy, error, act } = useAct();
  if (!of || !product || (held === undefined && !problem)) return null;
  const may = iMay('contract.set'), draft = product.kind === 'draft';
  return (
    <Fold label="Data contract" says={!held ? (problem ? "Couldn't be read" : 'None yet') : broken === null ? 'Checking…' : broken.length ? `${broken.length} failing` : 'Kept'} tone={broken?.length || problem ? 'bad' : held && broken ? 'good' : undefined} at={!!broken?.length || !!problem}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {may && held !== undefined && <span className="flex gap-1.5"><Button size="sm" onClick={() => setOpen(true)}>{held ? 'Change the contract' : 'Set a contract'}</Button>{held && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => run('contract.remove', {}))}>Remove it</Button>}</span>}
      </div>
      {held ? (
        <div className="grid gap-4 text-[13px] sm:grid-cols-2">
          <div>
            <ul aria-label="What it says" className="space-y-1">{contractWords(held.contract).map((w) => <li key={w} className="break-words">{w}</li>)}</ul>
            <p className="mt-2 text-[12px] text-muted">Set by {held.by.name}, {day(held.at)}. Checked on every refresh, and before a version is published.</p>
          </div>
          <div data-contract={broken === null ? 'checking' : broken.length ? 'broken' : 'kept'} aria-live="polite">
            {broken === null ? <p className="text-[12px] text-muted">Checking this data…</p> : !broken.length ? <p className="text-good">✓ This data keeps it</p> : (
              <>
                <p className="font-medium text-bad">{broken.length === 1 ? 'This data breaks it' : `This data breaks it in ${broken.length} places`}</p>
                <ul className="mt-1.5 space-y-1.5">{broken.map((b) => <li key={b.item} className="break-words">{b.title.replace(/^Contract: (.)/, (_, c: string) => c.toUpperCase())}<span className="block text-[12px] text-muted">{b.detail}</span></li>)}</ul>
                {draft && <p className="mt-1.5 text-[12px] text-muted">Each is an error once the draft is submitted, and stops publishing.</p>}
              </>
            )}
          </div>
        </div>
      ) : !problem && <p className="text-[12px] text-muted">None yet. {may ? 'Say what the data has to be like, and each refresh is checked against it.' : 'An Engineer can say what the data has to be like.'}</p>}
      {(error || problem) && <Problem>{error || problem}</Problem>}
      {open && <ContractDialog was={held?.contract ?? null} onClose={() => setOpen(false)} />}
    </Fold>
  );
}

interface Line { name: string; kind: ContractKind; on: boolean; missing: string; key: boolean }
const whole = (t: string) => (t.trim() === '' ? undefined : Number(t));

function ContractDialog({ was, onClose }: { was: Contract | null; onClose: () => void }) {
  const profile = useApp((s) => s.profile)!, { busy, error, act } = useAct();
  const linesOf = (c: Contract | null): Line[] => {
    const own = new Map(c?.columns.map((x) => [x.name, x])), names = [...new Set([...(c?.columns.map((x) => x.name) ?? []), ...profile.columns.map((x) => x.name)])];
    return names.map((name) => { const x = own.get(name); return { name, kind: x?.kind ?? kindIn(profile.columns.find((p) => p.name === name)!.type), on: !!x, missing: x?.missing === undefined ? '' : String(x.missing), key: !!c?.key?.includes(name) }; });
  };
  const [lines, setLines] = useState(() => linesOf(was)), [min, setMin] = useState(String(was?.rows?.min ?? '')), [max, setMax] = useState(String(was?.rows?.max ?? ''));
  const [days, setDays] = useState(String(was?.fresh?.days ?? '')), [by, setBy] = useState(was?.fresh?.column ?? '');
  const set = (name: string, change: Partial<Line>) => setLines((l) => l.map((x) => (x.name === name ? { ...x, ...change } : x)));
  const suggest = () => { const c = contractFromData(); setLines(linesOf(c)); setMin(String(c.rows?.min ?? '')); setMax(''); };
  const on = lines.filter((l) => l.on), dates = on.filter((l) => l.kind === 'date'), key = on.filter((l) => l.key).map((l) => l.name), column = dates.some((d) => d.name === by) ? by : '';
  const contract: Contract = {
    columns: on.map((l) => ({ name: l.name, kind: l.kind, ...(whole(l.missing) === undefined ? {} : { missing: whole(l.missing)! }) })), ...(key.length ? { key } : {}),
    ...(min.trim() || max.trim() ? { rows: { ...(whole(min) === undefined ? {} : { min: whole(min)! }), ...(whole(max) === undefined ? {} : { max: whole(max)! }) } } : {}),
    ...(days.trim() ? { fresh: { days: whole(days)!, ...(column ? { column } : {}) } } : {}),
  };
  const save = () => act(() => run('contract.set', { contract })).then((ok) => { if (ok) onClose(); });
  const number = (label: string, value: string, change: (v: string) => void, props: object = {}) => <input type="number" min={0} step={1} aria-label={label} value={value} onChange={(e) => change(e.target.value)} className={cx(field, 'w-28!')} {...props} />;
  return (
    <Dialog wide title="Data contract" busy={busy} onClose={onClose} actions={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || (!on.length && !contract.rows && !contract.fresh)} onClick={() => void save()}>{busy ? 'Saving…' : 'Save the contract'}</Button></>}>
      <p className="mt-2 text-[13px] text-ink-2">What the data has to be like in this version and every next one. A break is an error that stops publishing.</p>
      <Button size="sm" className="mt-3" onClick={suggest}>Suggest one from this data</Button>
      <div className="mt-3 max-h-72 overflow-auto rounded-lg border border-line">
        <table className="w-full text-left text-[13px]">
          <thead className="sticky top-0 bg-panel text-[12px] text-muted"><tr><th className="px-3 py-2 font-medium">Column</th><th className="px-2 py-2 font-medium">Is</th><th className="px-2 py-2 font-medium">Missing up to</th><th className="px-3 py-2 font-medium">Key</th></tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={l.name} className={cx('border-t border-line', !l.on && 'text-muted')}>
              <td className="max-w-56 px-3 py-1.5"><label className="flex items-center gap-2"><input type="checkbox" checked={l.on} onChange={(e) => set(l.name, { on: e.target.checked })} /><span className="truncate font-mono text-[12px]" title={l.name}>{l.name}</span></label></td>
              <td className="whitespace-nowrap px-2 py-1.5">{KIND_WORDS[l.kind]}</td>
              <td className="px-2 py-1.5"><span className="flex items-center gap-1">{number(`${l.name}: percent that may be missing`, l.missing, (v) => set(l.name, { missing: v }), { disabled: !l.on, max: 100, placeholder: 'any', className: cx(field, 'h-7! w-16!') })}%</span></td>
              <td className="px-3 py-1.5"><input type="checkbox" aria-label={`${l.name} is part of the key`} disabled={!l.on} checked={l.on && l.key} onChange={(e) => set(l.name, { key: e.target.checked })} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="mt-4 space-y-3 text-[13px]">
        <p className="flex flex-wrap items-center gap-2"><span className="w-20 font-medium">Rows</span>at least {number('The least rows', min, setMin)} at most {number('The most rows', max, setMax)}</p>
        <p className="flex flex-wrap items-center gap-2"><span className="w-20 font-medium">Freshness</span>no older than {number('Days the data stays current', days, setDays, { min: 1 })} days, by
          <select aria-label="What says how old it is" value={column} onChange={(e) => setBy(e.target.value)} className={cx(field, 'w-auto! max-w-48')}><option value="">when it was read</option>{dates.map((d) => <option key={d.name} value={d.name}>the newest {d.name}</option>)}</select></p>
      </div>
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}
