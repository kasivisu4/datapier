// A bar chart drawn as a list: a row per category with its value, its rows, a bar, and a tick box. It is a Mosaic
// client on the dashboard's one selection, so it follows every other chart; its ticks are a clause of that selection,
// so every other chart follows it. Its own ticks don't narrow its own numbers, as with a click on a bar.
import { useEffect, useMemo, useRef, useState } from 'react';
import { clausePoints, makeClient, type MosaicClient } from '@uwdata/mosaic-core';
import { verbatim } from '@uwdata/mosaic-sql';
import type { ListQuery } from '../spec/buildSpec';
import type { Frame } from '../spec/arrange';
import { predicateSql, query } from '../engine/duckdb';
import { periodName } from '../core/period';
import type { Look } from '../core/chartSpec';
import { useApp } from '../app/store';
import { dashboardFilter } from './Charts';
import { cell, int, pct } from './format';
import { cx } from './primitives';

interface Item { key: unknown; value: number | null; rows: number }

const num = (v: unknown): number | null => (v == null ? null : typeof v === 'bigint' ? Number(v) : typeof v === 'number' ? v : Number(v));
/** A value the same whether it came from Mosaic or from a query: dates as dates, so a tick selects the right one. */
const keyValue = (v: unknown, dated: boolean) => (typeof v === 'bigint' ? Number(v) : dated && (typeof v === 'number' || typeof v === 'string') ? new Date(v) : v);
const idOf = (v: unknown) => (v instanceof Date ? `d${v.getTime()}` : `${typeof v}:${String(v)}`);

function itemsOf(data: unknown, dated: boolean): Item[] {
  const rows = (data as { toArray?: () => unknown[] })?.toArray?.() ?? (Array.isArray(data) ? data : []);
  return rows.map((r) => {
    const o = r as Record<string, unknown>;
    return { key: keyValue(o.key, dated), value: num(o.value), rows: num(o.rows) ?? 0 };
  });
}

const whereOf = (filter: unknown) => {
  const parts = (Array.isArray(filter) ? filter : [filter]).filter((x) => x != null && x !== true && x !== '').map(predicateSql);
  return parts.length ? `WHERE ${parts.map((x) => `(${x})`).join(' AND ')}` : '';
};

const grouped = (l: ListQuery, where = '') => `SELECT ${l.key} AS key, ${l.value} AS value, count(*) AS rows FROM ${l.from} ${where} GROUP BY 1`;

/** What a list's clauses come from, kept by Tile: a dashboard that is closed and opened again finds its ticks. */
interface Source { reset(): void; picked: unknown[]; /** The query of the list on screen now, if there is one. */ on: string | null }
const sources = new Map<string, Source>();
const sourceOf = (keep: string) => { const s = sources.get(keep) ?? { reset: () => {}, picked: [], on: null }; sources.set(keep, s); return s; };
/** What a Tile's ticks come from, to tell them from the other charts' selections. */
export const listSource = (tile: string): unknown => sources.get(tile);
/** The dashboard is not on screen, so its lists are away, not gone. */
const away = () => { const s = useApp.getState(); return s.panel !== 'dashboard' || !!s.settings; };

export function ListChart({ keep, list, frame, hue = 'palette', version, onPick }: { /** The names of the rows ticked now, or null when the last one was let go of. */ onPick?: (names: string | null) => void; /** The Tile it is on the dashboard. */ keep?: string; list: ListQuery; frame: Frame; hue?: Look['hue']; version: number }) {
  const dated = !!list.period;
  const [items, setItems] = useState<Item[] | null>(null);
  const [all, setAll] = useState<Map<string, Item>>(new Map());
  const own = useMemo<Source>(() => ({ reset: () => {}, picked: [], on: null }), []);
  const source = keep ? sourceOf(keep) : own;
  const [picked, setTicks] = useState<unknown[]>(() => (dashboardFilter.valueFor(source) != null ? source.picked : []));
  const setPicked = (next: unknown[]) => { source.picked = next; setTicks(next); };
  const [error, setError] = useState<string | null>(null);
  const client = useRef<MosaicClient | null>(null);
  const field = useMemo(() => verbatim(list.key), [list.key]);
  const ask = JSON.stringify([list.from, list.key, list.value]);

  useEffect(() => {
    let alive = true;
    setError(null);
    source.on = ask;
    // Clearing the selection calls this: it unticks every row.
    source.reset = () => setPicked([]);
    const made = makeClient({
      selection: dashboardFilter,
      // Its groups are its categories, which a filter can empty: Mosaic's ready-made sums would miss that.
      filterStable: false,
      query: (filter) => grouped(list, whereOf(filter)),
      queryResult: (data) => { if (alive) setItems(itemsOf(data, dated)); },
      queryError: (e) => { if (alive) setError(e.message); },
    });
    client.current = made;
    // Its own ticks, from before it was away, don't narrow its own numbers.
    const mine = dashboardFilter.clauses.find((c) => c.source === source);
    if (mine) { Object.assign(mine, { clients: new Set([made]) }); void made.requestQuery(); }
    // Every row, once: what the bars of totals are measured against.
    query(grouped(list), 'List (all rows)').then(
      (rows) => { if (alive) setAll(new Map(itemsOf(rows, dated).map((i) => [idOf(i.key), i]))); },
      () => {},
    );
    return () => {
      alive = false;
      made.destroy();
      client.current = null;
      source.on = null;
      // A list that is gone selects nothing. One drawn again at once, or away with its dashboard, isn't gone.
      setTimeout(() => {
        if (source.on === ask || away() || dashboardFilter.valueFor(source) == null) return;
        dashboardFilter.update(clausePoints([field], null, { source }));
        source.reset();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, version]);

  const name = (k: unknown) => (k == null ? 'No value' : k instanceof Date && list.period ? periodName(k, list.period) : String(k));
  const toggle = (key: unknown) => {
    const id = idOf(key);
    const next = picked.some((p) => idOf(p) === id) ? picked.filter((p) => idOf(p) !== id) : [...picked, key];
    setPicked(next);
    dashboardFilter.update(clausePoints([field], next.length ? next.map((v) => [v]) : null, { source, clients: new Set(client.current ? [client.current] : []) }));
    onPick?.(next.length ? next.map(name).join(', ') : null);
  };

  if (error) return <p className="text-xs text-bad">This list could not be drawn: {error}</p>;
  if (!items) return <div data-plot style={{ height: frame.height }} aria-busy="true" />;

  const total = !!list.total;
  const byValue = [...items].sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  const kept = list.limit ? byValue.slice(0, list.limit) : byValue;
  const shown = list.sort === 'label' ? [...kept].sort((a, b) => (a.key instanceof Date && b.key instanceof Date ? a.key.getTime() - b.key.getTime() : String(a.key).localeCompare(String(b.key), 'en', { numeric: true }))) : kept;
  const rowsInAll = items.reduce((t, i) => t + i.rows, 0) || 1;
  const longest = Math.max(0, ...shown.map((i) => Math.abs(i.value ?? 0)), ...(total ? shown.map((i) => Math.abs(all.get(idOf(i.key))?.value ?? 0)) : []));
  const width = (v: number | null | undefined) => `${longest ? Math.max(0, (100 * Math.abs(v ?? 0)) / longest) : 0}%`;
  const show = (v: number | null) => (v == null ? '–' : list.percent ? pct(v) : cell(v));
  const any = picked.length > 0;

  return (
    <div data-plot className="flex flex-col" style={{ height: frame.height }}>
      <div className="flex items-baseline justify-between px-1.5 pb-1 text-[11px] text-muted">
        <span className="truncate">{list.label}</span>
        <span className="shrink-0">{list.count ? 'share' : 'rows'}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1" role="group" aria-label={`${list.label}: tick to select`}>
      {shown.map((i) => {
        const on = picked.some((p) => idOf(p) === idOf(i.key));
        const whole = all.get(idOf(i.key));
        return (
          <label key={idOf(i.key)} className={cx('grid cursor-pointer grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-md px-1.5 py-1 hover:bg-faint', on && 'bg-wash', any && !on && 'opacity-55')}>
            <input type="checkbox" className="m-0" checked={on} onChange={() => toggle(i.key)} />
            <span className="truncate text-xs text-ink" title={name(i.key)}>{name(i.key)}</span>
            <span className="whitespace-nowrap text-right text-xs tabular-nums text-ink">
              {show(i.value)}
              <span className="ml-1.5 text-[11px] text-muted">{list.count ? pct((100 * i.rows) / rowsInAll, 1) : `${int(i.rows)} rows`}</span>
            </span>
            <span className="relative col-span-2 col-start-2 mt-0.5 h-1 overflow-hidden rounded-full bg-wash">
              {total && whole && <span className="absolute inset-y-0 left-0 rounded-full bg-edge" style={{ width: width(whole.value) }} />}
              <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: width(i.value), background: hue !== 'palette' ? `var(--hue-${hue})` : on ? 'var(--chart-selected)' : any ? 'var(--chart-muted)' : 'var(--chart-primary)' }} />
            </span>
          </label>
        );
      })}
      {!shown.length && <p className="text-xs text-muted">No rows.</p>}
      </div>
    </div>
  );
}
