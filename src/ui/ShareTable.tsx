// A table of groups with a bar for each share beside its exact number, and a mark on a number that rests on few values.
import { useEffect, useState } from 'react';
import { useApp } from '../app/store';
import { query, type Row } from '../engine/duckdb';
import { FEW_MEASURED, type ShareTable as Shares } from '../spec/compile';
import { cell, int, pct } from './format';

const share = (part: unknown, whole: unknown) => (Number(whole) > 0 && Number(part) >= 0 ? (100 * Number(part)) / Number(whole) : null);

/** An exact number, with its share of the whole as a bar behind it and in words beside it. */
function Bar({ of, children }: { of: number | null; children: string }) {
  if (of === null) return <>{children}</>;
  return (
    <span className="flex items-center justify-end gap-2">
      <span>{children}</span>
      <span className="relative h-3.5 w-8 shrink-0 @lg:w-16 overflow-hidden rounded-[3px] bg-wash" aria-hidden><span data-share-bar className="absolute inset-y-0 left-0 bg-chart-primary opacity-70" style={{ width: `${of}%` }} /></span>
      <span className="w-11 shrink-0 text-right text-[11px] text-muted">{pct(of, 1)}</span>
    </span>
  );
}

export function ShareTable({ shares }: { shares: Shares }) {
  const version = useApp((s) => s.viewVersion);
  const [got, setGot] = useState<{ rows: Row[] } | { error: string } | null>(null);
  useEffect(() => {
    let alive = true;
    query(shares.sql, 'Share table').then((rows) => { if (alive) setGot({ rows }); }, (e: Error) => { if (alive) setGot({ error: e.message }); });
    return () => { alive = false; };
  }, [shares.sql, version]);
  if (!got) return <p className="text-xs text-muted">Running…</p>;
  if ('error' in got) return <p className="text-xs text-bad">{got.error}</p>;
  if (!got.rows.length) return <p className="text-xs text-muted">No rows.</p>;
  const { adds, written, percent, reads } = shares;
  const number = (v: unknown) => (v == null ? '–' : `${written?.before ?? ''}${percent ? pct(Number(v)) : cell(v)}${written?.after ?? ''}`);
  // A count of rows is its own number: it isn't said twice.
  const rowsToo = shares.label !== 'Rows' && !got.rows.every((r) => Number(r.v) === Number(r.n));
  const th = 'sticky top-0 whitespace-nowrap bg-faint px-2.5 py-1.5 font-medium text-ink-2';
  const td = 'whitespace-nowrap px-2.5 py-1';
  return (
    // In a half-width card the bars are shorter, and a table still too wide scrolls.
    <div className="@container overflow-x-auto">
      <table data-share-table className="w-full text-xs tabular-nums">
        <thead>
          <tr>
            <th className={`${th} text-left`}>{shares.group}</th>
            <th className={`${th} text-right`}>{shares.label}</th>
            {rowsToo && <th className={`${th} text-right`}>Rows</th>}
            {reads.length > 0 && <th className={`${th} text-right`} title={`Rows with a value in ${reads.join(' and ')}`}>Measured</th>}
          </tr>
        </thead>
        <tbody>
          {got.rows.map((r, i) => {
            const few = reads.length > 0 && Number(r.measured) < FEW_MEASURED;
            return (
              <tr key={i} className="border-t border-line">
                <td className={td}>{r.g == null ? 'Blank' : cell(r.g)}</td>
                <td className={`${td} text-right`}>
                  <span className="flex items-center justify-end gap-1.5">
                    {few && <span data-few className="rounded bg-warn-soft px-1.5 py-px text-[11px] font-medium text-warn" title={`Only ${pct(Number(r.measured), 1)} of its rows have a value`}>&lt;{FEW_MEASURED}% measured</span>}
                    <Bar of={adds ? share(r.v, r.total) : null}>{number(r.v)}</Bar>
                  </span>
                </td>
                {rowsToo && <td className={`${td} text-right`}><Bar of={share(r.n, r.rows)}>{int(Number(r.n))}</Bar></td>}
                {reads.length > 0 && <td className={`${td} text-right`}>{pct(Number(r.measured), 1)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
