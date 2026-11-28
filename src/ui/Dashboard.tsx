import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp, usePack, useTiles, type TileData } from '../app/store';
import type { Tile } from '../core/layout';
import type { CatalogChart } from '../core/pack';
import { run, suggestionsFor } from '../tools';
import { prompt } from '../app/prompt';
import type { Suggestion } from '../core/tileFacts';
import { buildSpec, TILE_OPTIONS } from '../spec/buildSpec';
import type { DomainPack, Kpi } from '../core/pack';
import { query } from '../engine/duckdb';
import { AutoChart, dashboardFilter, MosaicChart } from './Charts';
import { Button, Card, CheckBadge, cx, Tag } from './primitives';
import { int, money, pct } from './format';

const formatKpi = (v: unknown, f: Kpi['format']) => (f === 'int' ? int(Number(v)) : f === 'money' ? money(Number(v)) : f === 'pct' ? pct(Number(v)) : v == null ? '–' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }));

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(900);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function filterWhere(): string {
  const p = dashboardFilter.predicate(null);
  const parts = (Array.isArray(p) ? p : [p]).filter((x) => x != null && x !== true && x !== '').map(String);
  return parts.length ? `WHERE ${parts.map((x) => `(${x})`).join(' AND ')}` : '';
}

export function Dashboard() {
  const brief = useApp((s) => s.history.present.brief);
  const built = useApp((s) => s.built);
  const version = useApp((s) => s.viewVersion);
  const checks = useApp((s) => s.checks);
  const tiles = useTiles();
  const tileData = useApp((s) => s.tileData);
  // Suggestions read the Tile facts; subscribing here redraws when they arrive.
  const tileFacts = useApp((s) => s.tileFacts);
  const suggestions = useMemo(() => new Map(tiles.map((t) => [t.id, suggestionsFor(t)])), [tiles, tileFacts]);
  const fixable = [...suggestions.entries()].filter(([id, list]) => list.some((x) => x.patch) && !tiles.find((t) => t.id === id)?.view.hidden).length;
  const filterActive = useApp((s) => s.filterActive);
  const pack = usePack();
  const [ref, width] = useWidth<HTMLDivElement>();
  // Round the width so small resizes don't redraw every chart.
  const w = Math.floor(width / 40) * 40;
  const { charts } = useMemo(() => buildSpec(pack, brief, tiles, w), [pack, brief, tiles, w]);
  const chartById = useMemo(() => new Map(charts.map((c) => [c.id, c])), [charts]);
  const titles = useMemo(() => new Map(pack.charts(brief).map((c) => [c.id, c.title])), [pack, brief]);
  const kpis = useMemo(() => pack.kpis(brief), [pack, brief]);

  if (!built) {
    return (
      <div className="mx-auto mt-16 max-w-md text-center text-ink-2">
        <p className="font-medium text-ink">The dashboard is built once the Brief is settled enough.</p>
        <p className="mt-1 text-xs">Answer the questions on the right, or skip them and build on the assumptions. Skipped assumptions stay marked.</p>
        <Button className="mt-4" onClick={() => void run('questions.buildWithAssumptions', {})}>Build with assumptions</Button>
      </div>
    );
  }

  const visible = tiles.filter((t) => !t.view.hidden);
  const hidden = tiles.filter((t) => t.view.hidden);
  const unsettled = brief.order.map((id) => brief.fields[id]).filter((f) => f.affectsNumbers && f.status !== 'confirmed');
  const assumed = unsettled.filter((f) => f.kind !== 'role');
  const assumedColumns = unsettled.length - assumed.length;
  const failed = checks.filter((c) => c.status === 'failed').length;
  const unchecked = checks.filter((c) => c.status === 'unchecked').length;

  return (
    <div ref={ref} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-ink-2">Checks:</span>
        {unchecked > 0 ? <CheckBadge status="unchecked" /> : failed > 0 ? <CheckBadge status="failed" /> : <CheckBadge status="passed" />}
        <span className="text-muted">{checks.length - failed - unchecked} passed · {failed} failed · {unchecked} unchecked</span>
        <span className="ml-auto" />
        {fixable > 0 && (
          <Button size="sm" variant="ghost" onClick={() => void run('tile.applySuggestions', {})} title="Apply every suggested readability fix. One Undo reverts them all.">
            Apply suggested fixes ({fixable} tile{fixable > 1 ? 's' : ''})
          </Button>
        )}
        {filterActive && (
          <Button size="sm" variant="ghost" onClick={() => dashboardFilter.reset()}>Clear filter ✕</Button>
        )}
      </div>

      {unsettled.length > 0 && (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
          These numbers rest on assumptions you have not confirmed
          {assumed.length > 0 && <>: {assumed.map((f) => f.label.toLowerCase()).join('; ')}</>}
          {assumedColumns > 0 && <>{assumed.length > 0 ? ', plus ' : ': '}{assumedColumns} column mapping{assumedColumns > 1 ? 's' : ''} (see the Brief)</>}.
        </p>
      )}

      <Kpis version={version} pack={pack} kpis={kpis} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {visible.map((t) => {
          const full = t.view.size === 'full' ? 'xl:col-span-2' : undefined;
          const menu = <TileMenu tile={t} type={chartById.get(t.id)?.type ?? null} index={tiles.indexOf(t)} last={tiles.length - 1} />;
          if (t.source.kind !== 'brief') return <DataTile key={t.id} tile={t} data={tileData[t.id]} filterActive={filterActive} menu={menu} className={full} />;
          const c = chartById.get(t.id);
          if (!c) return null;
          const unsettled = c.uses.filter((u) => brief.fields[u] && brief.fields[u].status !== 'confirmed');
          return (
            <Card key={t.id} className={full} title={c.title} right={<>{unsettled.length ? <Tag tone="warn">{unsettled.length} assumed</Tag> : c.uses.length ? <Tag tone="accent">Confirmed</Tag> : null}{menu}</>}>
              <Suggestions tile={t.id} list={suggestions.get(t.id) ?? []} />
              <MosaicChart spec={c.spec} version={version} />
            </Card>
          );
        })}
      </div>

      {hidden.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted">Hidden:</span>
          {hidden.map((t) => (
            <Button key={t.id} size="sm" variant="ghost" title="Show this tile again" onClick={() => void run('tile.hide', { tile: t.id, hidden: 'no' })}>
              {t.view.title || titles.get(t.id) || 'Tile'} ↺
            </Button>
          ))}
        </div>
      )}
      <p className="text-[11px] text-muted">Drag across the monthly chart or the histogram, or click bars, to cross-filter. Filtering runs as SQL in DuckDB.</p>
    </div>
  );
}

/** Readability fixes from Tile facts. Applying or dismissing one is a Tool call, and can be undone. */
function Suggestions({ tile, list }: { tile: string; list: Suggestion[] }) {
  if (!list.length) return null;
  return (
    <ul className="mb-2 space-y-1">
      {list.map((x) => (
        <li key={x.id} className={cx('flex items-start gap-2 rounded px-2 py-1 text-[11px]', x.patch ? 'bg-accent-soft text-[#1c4f8f]' : 'bg-warn-soft text-warn')}>
          <span className="flex-1">{x.text}</span>
          {x.patch && (
            <button className="cursor-pointer font-medium hover:underline" onClick={() => void run('tile.applySuggestions', { tile, suggestion: x.id })}>Apply</button>
          )}
          <button className="cursor-pointer opacity-60 hover:opacity-100" aria-label="Dismiss suggestion" title="Don't suggest this again" onClick={() => void run('tile.dismissSuggestion', { tile, suggestion: x.id })}>✕</button>
        </li>
      ))}
    </ul>
  );
}

function DataTile({ tile, data, filterActive, menu, className }: { tile: Tile; data?: TileData; filterActive: boolean; menu: ReactNode; className?: string }) {
  const sqlTile = tile.source.kind === 'sql';
  return (
    <Card
      className={className}
      tone={sqlTile ? 'dashed' : undefined}
      title={tile.view.title ?? (sqlTile ? 'SQL tile' : 'Answer')}
      right={<>{sqlTile ? <CheckBadge status="nobrief" /> : <Tag tone="accent">From Q&A</Tag>}{menu}</>}
    >
      {filterActive && <p className="mb-2 text-[11px] text-warn">The dashboard filter does not apply to this tile.</p>}
      {sqlTile && <p className="mb-2 text-[11px] text-muted">Your SQL decides what this shows. The Brief's Checks do not cover it.</p>}
      {!data ? <p className="text-xs text-muted">Running…</p> : data.error ? <p className="text-xs text-bad">{data.error}</p> : <AutoChart rows={data.rows} columns={data.columns} kind={tile.view.chart ?? 'table'} />}
    </Card>
  );
}

/** Every change here is a Tool call, the same one a prompt would make, and can be undone. */
function TileMenu({ tile, type, index, last }: { tile: Tile; type: CatalogChart['type'] | null; index: number; last: number }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const can = (o: 'scale' | 'topN' | 'sort' | 'labels') => type != null && TILE_OPTIONS[type].includes(o);
  const v = tile.view;
  const id = tile.id;
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen(!open)} className="cursor-pointer rounded px-1.5 text-muted hover:bg-[#f0efea] hover:text-ink" aria-label="Tile options" aria-expanded={open}>⋯</button>
      {open && (
        <div className="absolute right-0 top-6 z-20 w-64 space-y-2 rounded-lg border border-line bg-panel p-3 text-xs shadow-lg">
          <form onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; void prompt(text.trim(), id); setText(''); setOpen(false); }}>
            <input
              autoFocus value={text} onChange={(e) => setText(e.target.value)}
              placeholder='Change this chart: "top 10", "log scale"…' aria-label="Change this chart"
              className="h-7 w-full rounded border border-line px-2 text-xs outline-none focus:border-accent"
            />
          </form>
          {can('scale') && <Choice label="Scale" value={v.scale ?? 'linear'} options={[['linear', 'Linear'], ['log', 'Log']]} pick={(x) => run('tile.scale', { tile: id, scale: x as 'linear' | 'log' })} />}
          {can('topN') && <Choice label="Show" value={String(v.topN ?? 'all')} options={[['all', 'All'], ['10', 'Top 10'], ['15', '15'], ['25', '25']]} pick={(x) => run('tile.topN', x === 'all' ? { tile: id } : { tile: id, n: Number(x) })} />}
          {can('sort') && <Choice label="Sort" value={v.sort ?? 'label'} options={[['label', 'Label'], ['value', 'Value']]} pick={(x) => run('tile.sort', { tile: id, by: x as 'value' | 'label' })} />}
          {can('labels') && <Choice label="Labels" value={v.labels ?? 'auto'} options={[['auto', 'Auto'], ['rotate', 'Rotate'], ['hide', 'Hide']]} pick={(x) => run('tile.labels', { tile: id, labels: x as 'auto' | 'rotate' | 'hide' })} />}
          {tile.source.kind !== 'brief' && <Choice label="Chart" value={v.chart ?? 'table'} options={[['bar', 'Bar'], ['line', 'Line'], ['table', 'Table'], ['number', 'Number']]} pick={(x) => run('tile.chart', { tile: id, chart: x as 'bar' | 'line' | 'table' | 'number' })} />}
          <Choice label="Size" value={v.size ?? 'half'} options={[['half', 'Half'], ['full', 'Full']]} pick={(x) => run('tile.size', { tile: id, size: x as 'half' | 'full' })} />
          <div className="flex items-center gap-1 border-t border-line pt-2">
            <Button size="sm" variant="ghost" disabled={index <= 0} onClick={() => void run('tile.move', { tile: id, to: index - 1 })} aria-label="Move earlier">←</Button>
            <Button size="sm" variant="ghost" disabled={index >= last} onClick={() => void run('tile.move', { tile: id, to: index + 1 })} aria-label="Move later">→</Button>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => { setOpen(false); void run('tile.hide', { tile: id, hidden: 'yes' }); }}>Hide tile</Button>
            {tile.source.kind !== 'brief' && <Button size="sm" variant="ghost" onClick={() => void run('layout.removeTile', { tile: id })}>Remove</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

function Choice({ label, value, options, pick }: { label: string; value: string; options: [string, string][]; pick: (v: string) => unknown }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-muted">{label}</span>
      <div className="flex flex-wrap gap-1">
        {options.map(([id, text]) => (
          <button key={id} onClick={() => void pick(id)} className={cx('cursor-pointer rounded px-2 py-0.5', id === value ? 'bg-ink text-white' : 'bg-[#f0efea] text-ink-2 hover:text-ink')}>{text}</button>
        ))}
      </div>
    </div>
  );
}

function Kpis({ version, pack, kpis }: { version: number; pack: DomainPack; kpis: Kpi[] }) {
  const [values, setValues] = useState<Record<string, unknown> | null>(null);
  const key = JSON.stringify(kpis);
  useEffect(() => {
    let alive = true;
    const run = async () => {
      const where = filterWhere();
      const select = kpis.map((k, i) => `${k.sql} AS k${i}`).join(', ');
      const [r] = await query(`SELECT ${select} FROM "${pack.viewName}" ${where}`, where ? 'KPIs (filtered)' : 'KPIs');
      if (alive) setValues(r);
      useApp.setState({ filterActive: where !== '' });
    };
    void run();
    const onChange = () => void run();
    dashboardFilter.addEventListener('value', onChange);
    return () => {
      alive = false;
      dashboardFilter.removeEventListener('value', onChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, key, pack.viewName]);

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {kpis.map((k, i) => (
        <div key={k.label} className="rounded-lg border border-line bg-panel px-4 py-3">
          <div className="text-[11px] text-muted">{k.label}</div>
          <div className="mt-0.5 text-xl font-semibold tabular-nums">{values ? formatKpi(values[`k${i}`], k.format) : '–'}</div>
        </div>
      ))}
    </div>
  );
}
