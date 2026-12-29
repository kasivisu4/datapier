// Which part of a Hugging Face dataset to read, and how much of it. The same on the start page and beside open data.
import { useState } from 'react';
import type { DatasetChoice } from '../app/store';
import { aboutPart, DEFAULT_ROW_CAP } from '../core/hfDataset';
import { cx } from './primitives';
import { field, linkMuted, primary } from './startStyle';

/** A Hugging Face dataset's parts, and how many rows to load. */
export function DatasetPicker({ choice, onOpen, onCancel, does = 'Open' }: { choice: DatasetChoice; onOpen: (choice: DatasetChoice, most: number) => void; onCancel: () => void; does?: string }) {
  const [part, setPart] = useState(choice.part);
  const [limit, setLimit] = useState(DEFAULT_ROW_CAP.toLocaleString('en-US'));
  const most = Number(limit.replace(/[,\s_]/g, ''));
  const ok = Number.isInteger(most) && most > 0;
  const rows = choice.parts.find((p) => p.id === part)?.rows ?? 0;
  return (
    <section aria-label="Choose what to load" className="card mt-3 px-4 py-4">
      <h2 className="text-[13px] font-semibold">{choice.repo} on Hugging Face</h2>
      {choice.parts.length > 1 && (
        <fieldset className="mt-2">
          <legend className="text-xs text-ink-2">It has {choice.parts.length} parts. Which one?</legend>
          <div className="mt-1.5 max-h-56 space-y-1 overflow-y-auto">
            {choice.parts.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-baseline gap-2">
                <input type="radio" name="dataset-part" checked={part === p.id} onChange={() => setPart(p.id)} />
                <span className="font-medium">{p.id}</span>
                <span className="text-xs text-muted">{aboutPart(p)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {choice.parts.length === 1 && <p className="mt-1 text-xs text-muted">{aboutPart(choice.parts[0])}</p>}
      <label className="mt-3 flex items-center gap-2 text-xs text-ink-2">
        Load at most
        <input aria-label="Most rows to load" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={cx(field, 'w-[104px] font-mono text-[13px] tabular-nums', !ok && 'border-bad')} />
        rows{rows > most && ok ? `, the first of ${rows.toLocaleString('en-US')}` : ''}
      </label>
      <p className="mt-1 text-xs text-muted">Only those rows are downloaded. A browser tab works well up to a few million.</p>
      <div className="mt-4 flex items-center gap-4">
        <button type="button" className={primary} disabled={!ok} onClick={() => onOpen({ ...choice, part }, most)}>{does}</button>
        <button type="button" className={linkMuted} onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
