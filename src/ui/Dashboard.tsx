import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { brief as currentBrief, fieldTypes, tileSpec, useApp, usePack, useTiles, viewFor, type TileData } from '../app/store';
import { checkFilter, describeFilter, filterColumn, filterValues, type Filter } from '../core/filter';
import type { Tile } from '../core/layout';
import type { ShapeType } from '../core/chartShape';
import { settingsOf, valueChannel, type ChartSpec, type Note } from '../core/chartSpec';
import { run, suggestionsFor } from '../tools';
import { PreBuildQuestions } from './Chat';
import type { Suggestion } from '../core/tileFacts';
import { buildSpec, columnsFor, type DrawFacts } from '../spec/buildSpec';
import { DRAW_OPTIONS } from '../spec/compile';
import type { DomainPack, Kpi } from '../core/pack';
import { query } from '../engine/duckdb';
import { AutoChart, dashboardFilter, MosaicChart } from './Charts';
import { Button, Card, CheckBadge, cx, Tag } from './primitives';
import { int, money, pct } from './format';

const formatKpi = (v: unknown, f: Kpi['format']) => (f === 'int' ? int(Number(v)) : f === 'money' ? money(Number(v)) : f === 'pct' ? pct(Number(v)) : v == null ? '–' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }));

/**
 * The live width of an element. A callback ref, so it starts measuring whenever the element appears;
 * an effect that ran once on mount missed elements rendered later (the dashboard appears after the build).
 */
export function useWidth<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(900);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width] as const;
}

export function filterWhere(): string {
  const p = dashboardFilter.predicate(null);
  const parts = (Array.isArray(p) ? p : [p]).filter((x) => x != null && x !== true && x !== '').map(String);
  return parts.length ? `WHERE ${parts.map((x) => `(${x})`).join(' AND ')}` : '';
}

/** A stable empty value, so memos don't recompute every render. */
const NO_OVERALLS: Record<string, number> = {};
const NO_FILTERS: Filter[] = [];
const NO_HIGHLIGHTS: Record<string, string[]> = {};

export function Dashboard() {
  const brief = useApp((s) => s.history.present.brief);
  const built = useApp((s) => s.built);
  const version = useApp((s) => s.viewVersion);
  const checks = useApp((s) => s.checks);
  const tiles = useTiles();
  const tileData = useApp((s) => s.tileData);
  const selected = useApp((s) => s.selectedTile);
  // Suggestions read the Tile facts; subscribing here redraws when they arrive.
  const tileFacts = useApp((s) => s.tileFacts);
  const profile = useApp((s) => s.profile);
  // Each Tile's full Chart spec and its hand settings, read once per change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const specs = useMemo(() => new Map(tiles.map((t) => [t.id, tileSpec(t)])), [tiles, brief]);
  const settings = (t: { id: string }) => settingsOf(specs.get(t.id)!);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fields = useMemo(() => fieldTypes(), [profile, brief]);
  const suggestions = useMemo(() => new Map(tiles.map((t) => [t.id, suggestionsFor(t)])), [tiles, tileFacts]);
  const fixable = [...suggestions.entries()].filter(([id, list]) => list.some((x) => x.patch) && !specs.get(id)?.look?.hidden).length;
  const filterActive = useApp((s) => s.filterActive);
  const pack = usePack();
  const [ref, width] = useWidth<HTMLDivElement>();
  // Round the width so small resizes don't redraw every chart.
  const w = Math.floor(width / 20) * 20;
  // What each chart needs to know about its data to draw readable axes and labels.
  const highlights = useApp((s) => s.highlights) ?? NO_HIGHLIGHTS;
  const overalls = useApp((s) => s.overalls) ?? NO_OVERALLS;
  const drawFacts = useMemo(() => {
    const out: Record<string, DrawFacts> = Object.fromEntries(Object.entries(tileFacts).map(([id, f]) => [id,
      f.kind === 'category' ? { categories: f.categories, longestLabel: f.longestLabel, max: f.max }
        : f.kind === 'distribution' ? { max: f.max, rows: f.rows } : {},
    ]));
    // Highlights by rank pick their categories from the data; the store keeps them current.
    for (const [id, ranked] of Object.entries(highlights)) out[id] = { ...out[id], ranked };
    return out;
  }, [tileFacts, highlights]);
  // Filtered views: each chart reads the view its Filters made, once the store has made it.
  const views = useApp((s) => s.views);
  const { charts, failed: broken = [] } = useMemo(() => buildSpec(pack, brief, tiles, w, drawFacts, fields, viewFor),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pack, brief, tiles, w, drawFacts, fields, views]);
  const failedById = useMemo(() => new Map(broken.map((f) => [f.id, f])), [broken]);
  const chartById = useMemo(() => new Map(charts.map((c) => [c.id, c])), [charts]);
  const titles = useMemo(() => new Map(pack.charts(brief).map((c) => [c.id, c.title])), [pack, brief]);
  const kpis = useMemo(() => pack.kpis(brief), [pack, brief]);

  if (!built) return <PreBuildQuestions />;

  const visible = tiles.filter((t) => !settings(t).hidden);
  const hidden = tiles.filter((t) => settings(t).hidden);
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
      </div>

      <FilterBar
        tiles={visible.flatMap((t) => (specs.get(t.id)?.filter?.length ? [{ id: t.id, title: settings(t).title || titles.get(t.id) || 'Chart', filters: specs.get(t.id)!.filter! }] : []))}
        brushed={filterActive}
      />

      {unsettled.length > 0 && (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
          These numbers rest on assumptions you have not confirmed
          {assumed.length > 0 && <>: {assumed.map((f) => f.label.toLowerCase()).join('; ')}</>}
          {assumedColumns > 0 && <>{assumed.length > 0 ? ', plus ' : ': '}{assumedColumns} column mapping{assumedColumns > 1 ? 's' : ''} (see the Brief)</>}.
        </p>
      )}

      <Kpis version={version} pack={pack} kpis={kpis} view={views?.shown || pack.viewName} />

      <div className={cx('grid items-start gap-4', columnsFor(w) === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
        {visible.map((t) => {
          const full = settings(t).size === 'full' && columnsFor(w) === 2 ? 'col-span-2' : undefined;
          const menu = <TileMenu tile={t} type={chartById.get(t.id)?.type ?? null} shown={chartById.get(t.id)?.shown} index={tiles.indexOf(t)} last={tiles.length - 1} />;
          const isSelected = selected === t.id;
          const ring = cx(full, isSelected && 'ring-1 ring-ink');
          const badge = <SuggestionBadge tile={t.id} list={suggestions.get(t.id) ?? []} />;
          if (t.source.kind === 'sql' || t.source.kind === 'answer') return <DataTile key={t.id} tile={t} data={tileData[t.id]} filterActive={filterActive} menu={<>{badge}{menu}</>} className={ring} selected={isSelected} />;
          const broken = failedById.get(t.id);
          if (broken) return <FailedTile key={t.id} failure={broken} className={ring} menu={menu} />;
          const c = chartById.get(t.id);
          if (!c) return null;
          const unsettled = c.uses.filter((u) => brief.fields[u] && brief.fields[u].status !== 'confirmed');
          return (
            <Card
              key={t.id} className={ring}
              title={<SelectTitle id={t.id} selected={isSelected}>{c.title}</SelectTitle>}
              right={<>{unsettled.length ? <Tag tone="warn">{unsettled.length} assumed</Tag> : null}{badge}{menu}</>}
            >
              {!!specs.get(t.id)?.filter?.length && (
                <div className="-mt-1 mb-1.5 flex flex-wrap items-center gap-1">
                  <span className="text-[11px] text-muted">This chart only:</span>
                  {specs.get(t.id)!.filter!.map((f, i) => <FilterChip key={i} on={t.id} filter={f} />)}
                </div>
              )}
              {c.shown != null && c.total != null && c.shown < c.total && (
                <p className="-mt-1 mb-1 text-[11px] text-muted">
                  The {c.shown} largest of {c.total.toLocaleString('en-US')} categories.{' '}
                  <button className="cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => void run('tile.topN', { tile: t.id })}>Show all</button>
                </p>
              )}
              {c.query ? (
                // Number and table charts are drawn from rows, not a Mosaic plot.
                !tileData[t.id] ? <p className="text-xs text-muted">Running…</p>
                  : tileData[t.id].error ? <p className="text-xs text-bad">{tileData[t.id].error}</p>
                    : <AutoChart rows={tileData[t.id].rows} columns={tileData[t.id].columns} kind={tableKind(specs.get(t.id)?.mark)} />
              ) : (
                <MosaicChart spec={c.spec} version={version} />
              )}
              <LineLegend spec={specs.get(t.id)} overall={overalls[t.id]} />
            </Card>
          );
        })}
      </div>

      {hidden.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted">Hidden:</span>
          {hidden.map((t) => (
            <Button key={t.id} size="sm" variant="ghost" title="Show this tile again" onClick={() => void run('tile.hide', { tile: t.id, hidden: 'no' })}>
              {settings(t).title || titles.get(t.id) || 'Tile'} ↺
            </Button>
          ))}
        </div>
      )}
      <p className="text-[11px] text-muted">Drag across the monthly chart or the histogram, or click bars, to cross-filter. Filtering runs as SQL in DuckDB.</p>
    </div>
  );
}

/** A chart title that aims the prompt bar at the chart when clicked. The chart itself keeps its clicks for filtering. */
function SelectTitle({ id, selected, children }: { id: string; selected: boolean; children: ReactNode }) {
  return (
    <button
      className={cx('cursor-pointer text-left hover:text-accent', selected && 'text-accent')}
      title={selected ? 'The prompt bar is aimed at this chart. Click again (or Esc) to let go.' : 'Aim the prompt bar at this chart'}
      onClick={() => useApp.setState({ selectedTile: selected ? null : id })}
    >
      {children}
    </button>
  );
}

/** Readability fixes from Tile facts, folded into one badge. Applying or dismissing one is a Tool call, and can be undone. */
function SuggestionBadge({ tile, list }: { tile: string; list: Suggestion[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  if (!list.length) return null;
  const fixes = list.filter((x) => x.patch).length;
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)} aria-expanded={open}
        className={cx('cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-medium', fixes ? 'bg-[#efeee9] text-ink-2 hover:bg-[#e5e3dc]' : 'bg-warn-soft text-warn')}
        title="Ways to make this chart easier to read"
      >
        {fixes ? `${fixes} fix${fixes > 1 ? 'es' : ''}` : 'Note'}
      </button>
      {open && (
        <div className="absolute right-0 top-6 z-20 w-72 space-y-1.5 rounded-lg border border-line bg-panel p-2 text-[11px] shadow-lg">
          {list.map((x) => (
            <div key={x.id} className={cx('flex items-start gap-2 rounded px-2 py-1.5', x.patch ? 'bg-[#f6f5f1]' : 'bg-warn-soft text-warn')}>
              <span className="flex-1">{x.text}</span>
              {x.patch && <button className="cursor-pointer font-medium text-accent hover:underline" onClick={() => void run('tile.applySuggestions', { tile, suggestion: x.id })}>Apply</button>}
              <button className="cursor-pointer opacity-60 hover:opacity-100" aria-label="Dismiss suggestion" title="Don't suggest this again" onClick={() => void run('tile.dismissSuggestion', { tile, suggestion: x.id })}>✕</button>
            </div>
          ))}
          {fixes > 1 && <Button size="sm" className="w-full" onClick={() => { setOpen(false); void run('tile.applySuggestions', { tile }); }}>Apply all {fixes}</Button>}
        </div>
      )}
    </div>
  );
}

function DataTile({ tile, data, filterActive, menu, className, selected }: { tile: Tile; data?: TileData; filterActive: boolean; menu: ReactNode; className?: string; selected: boolean }) {
  const sqlTile = tile.source.kind === 'sql';
  const dashboardFiltered = useApp((s) => !!s.history.present.layout.filters?.length);
  const unfiltered = dashboardFiltered && (sqlTile || !data?.where);
  return (
    <Card
      className={className}
      tone={sqlTile ? 'dashed' : undefined}
      title={<SelectTitle id={tile.id} selected={selected}>{tile.patch.title ?? (sqlTile ? 'SQL tile' : 'Answer')}</SelectTitle>}
      right={<>{sqlTile ? <CheckBadge status="nobrief" /> : <Tag tone="accent">From Q&A</Tag>}{menu}</>}
    >
      {filterActive && <p className="mb-2 text-[11px] text-warn">A selection on a chart does not apply to this tile.</p>}
      {unfiltered && <p className="mb-2 text-[11px] text-warn">{sqlTile ? 'Dashboard filters do not apply to your SQL tile.' : 'Not filtered: this answer reads the raw table.'}</p>}
      {sqlTile && <p className="mb-2 text-[11px] text-muted">Your SQL decides what this shows. The Brief's Checks do not cover it.</p>}
      {!data ? <p className="text-xs text-muted">Running…</p> : data.error ? <p className="text-xs text-bad">{data.error}</p> : <AutoChart rows={data.rows} columns={data.columns} kind={tableKind(tile.patch.mark)} />}
    </Card>
  );
}

/** Every change here is a Tool call, the same one a prompt would make, and can be undone. */
/** Labels for a chart's lines, under it: "- - Target · 13.7". A line's number is the one it was given, never typed text. */
function LineLegend({ spec, overall }: { spec?: ChartSpec; overall?: number }) {
  if (!spec) return null;
  const lines = (spec.notes ?? []).filter((n): n is Extract<Note, { kind: 'line' }> => n.kind === 'line');
  const v = valueChannel(spec);
  const relative = !!(v && spec[v]?.relative);
  const num = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 2 });
  // Every number here comes from the data (the overall value) or from where a line was asked to sit.
  const at = overall == null ? '' : ` · ${num(overall)}`;
  const items: { key: string; text: string; stroke: string; dash?: string }[] = [];
  if (relative && !lines.some((l) => l.value === 'overall')) items.push({ key: 'zero', text: `Zero is the overall value${at}`, stroke: '#55534d' });
  else if (!relative && spec.mark === 'point') items.push({ key: 'ref', text: `Overall${at}`, stroke: '#8a877f', dash: '4,3' });
  lines.forEach((l, i) => items.push({ key: `l${i}`, text: l.value === 'overall' ? `${l.label}${at}` : `${l.label} · ${num(l.value)}`, stroke: '#1d1d1b', dash: '6,3' }));
  if (!items.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-ink-2">
      {items.map((it) => (
        <span key={it.key} className="flex items-center gap-1.5">
          <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" stroke={it.stroke} strokeDasharray={it.dash} /></svg>
          {it.text}
        </span>
      ))}
    </div>
  );
}

/** SQL and answer tiles draw their rows with a small chart: these marks map onto it. */
const tableKind = (mark?: string): 'line' | 'bar' | 'table' | 'number' => (mark === 'line' || mark === 'bar' || mark === 'number' ? mark : mark === 'histogram' ? 'bar' : 'table');

/**
 * A chart that can't be drawn says why, and keeps the change: it works again if what it needs comes back.
 * A spec mistake offers Reset; a missing field also offers Hide.
 */
function FailedTile({ failure, className, menu }: { failure: { id: string; title: string; error: string; missing?: string }; className?: string; menu: ReactNode }) {
  return (
    <Card className={className} tone="dashed" title={failure.title} right={menu}>
      <p className="text-xs text-ink-2">{failure.missing ? `This chart needs ${failure.missing}, which this data doesn't have right now.` : 'This chart can\'t be drawn as it is.'}</p>
      <p className="mt-1 text-[11px] text-muted">{failure.error}</p>
      <div className="mt-2 flex gap-1.5">
        <Button size="sm" onClick={() => void run('tile.reset', { tile: failure.id })}>Reset to default</Button>
        <Button size="sm" variant="ghost" onClick={() => void run('tile.hide', { tile: failure.id, hidden: 'yes' })}>Hide</Button>
      </div>
    </Card>
  );
}

function TileMenu({ tile, type, shown, index, last }: { tile: Tile; type: ShapeType | null; shown?: number; index: number; last: number }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const can = (o: 'scale' | 'topN' | 'sort' | 'labels') => type != null && DRAW_OPTIONS[type].includes(o);
  const v = settingsOf(tileSpec(tile));
  const id = tile.id;
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen(!open)} className="cursor-pointer rounded px-1.5 text-muted hover:bg-[#f0efea] hover:text-ink" aria-label="Tile options" aria-expanded={open}>⋯</button>
      {open && (
        <div className="absolute right-0 top-6 z-20 w-64 space-y-2 rounded-lg border border-line bg-panel p-3 text-xs shadow-lg">
 {(type === 'bar-by-category' || type === 'ranked-bars' || type === 'dot-plot') && (() => {
            const spec = tileSpec(tile);
            const vch = valueChannel(spec);
            const relative = !!(vch && spec[vch]?.relative);
            return (
              <>
                <Choice label="Draw" value={spec.mark === 'point' ? 'point' : 'bar'} options={[['bar', 'Bars'], ['point', 'Dots']]} pick={(x) => run('tile.dots', { tile: id, dots: x === 'point' ? 'yes' : 'no' })} />
                <Choice label="Values" value={relative ? 'relative' : 'plain'} options={[['plain', 'As is'], ['relative', 'vs average']]} pick={(x) => run('tile.relative', { tile: id, relative: x === 'relative' ? 'average' : 'none' })} />
              </>
            );
          })()}
          {can('scale') && <Choice label="Scale" value={v.scale ?? 'linear'} options={[['linear', 'Linear'], ['log', 'Log']]} pick={(x) => run('tile.scale', { tile: id, scale: x as 'linear' | 'log' })} />}
          {can('topN') && <Choice label="Show" value={shown ? String(shown) : 'all'} options={[['all', 'All'], ['10', 'Top 10'], ['15', '15'], ['25', '25']]} pick={(x) => run('tile.topN', x === 'all' ? { tile: id } : { tile: id, n: Number(x) })} />}
          {can('sort') && <Choice label="Sort" value={v.sort ?? 'label'} options={[['label', 'Label'], ['value', 'Value']]} pick={(x) => run('tile.sort', { tile: id, by: x as 'value' | 'label' })} />}
          {can('labels') && <Choice label="Labels" value={v.labels ?? 'auto'} options={[['auto', 'Auto'], ['rotate', 'Rotate'], ['hide', 'Hide']]} pick={(x) => run('tile.labels', { tile: id, labels: x as 'auto' | 'rotate' | 'hide' })} />}
          {tile.source.kind !== 'brief' && <Choice label="Chart" value={tableKind(v.mark)} options={[['bar', 'Bar'], ['line', 'Line'], ['table', 'Table'], ['number', 'Number']]} pick={(x) => run('tile.chart', { tile: id, chart: x as 'bar' | 'line' | 'table' | 'number' })} />}
          <Choice label="Size" value={v.size ?? 'half'} options={[['half', 'Half'], ['full', 'Full']]} pick={(x) => run('tile.size', { tile: id, size: x as 'half' | 'full' })} />
          <div className="flex items-center gap-1 border-t border-line pt-2">
            <Button size="sm" variant="ghost" disabled={index <= 0} onClick={() => void run('tile.move', { tile: id, to: index - 1 })} aria-label="Move earlier">←</Button>
            <Button size="sm" variant="ghost" disabled={index >= last} onClick={() => void run('tile.move', { tile: id, to: index + 1 })} aria-label="Move later">→</Button>
            <span className="flex-1" />
            {(tileSpec(tile).notes?.length ?? 0) > 0 && <Button size="sm" variant="ghost" onClick={() => void run('chart.annotate', { tile: id, notes: [], clear: true })}>Clear notes</Button>}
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

/** A Filter's column name for people: the Brief role's label, or the column itself. */
function filterLabel(f: Filter): string {
  const b = currentBrief();
  if ('role' in f) return b.fields[f.role]?.label ?? f.role;
  return f.field;
}

/**
 * One Filter as a chip: what it keeps or drops, every value on hover, and ✕ to remove it. A filter that no
 * longer fits the data (a role unset, say) is shown as not applied, with why.
 */
function FilterChip({ on, filter }: { on: string; filter: Filter }) {
  let problem = '';
  try { checkFilter(filter, { brief: currentBrief(), fields: fieldTypes() }); } catch (e) { problem = e instanceof Error ? e.message : String(e); }
  let col = '';
  try { col = filterColumn(filter, currentBrief()); } catch { col = filterLabel(filter); }
  const values = filterValues(filter);
  const how = filter.keep?.length ? 'Only' : filter.drop?.length ? 'Everything except' : '';
  const hover = problem ? `Not applied: ${problem}` : `${col}${how ? ` · ${how}: ${values.join(', ')}` : ''}`;
  return (
    <span title={hover} className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]', problem ? 'border-warn text-warn line-through' : 'border-line bg-white text-ink')}>
      {describeFilter(filter, filterLabel(filter))}
      <button
        aria-label="Remove this filter" title="Remove this filter"
        className="cursor-pointer text-muted hover:text-ink"
        onClick={() => void run('filter.clear', { on, column: 'role' in filter ? filter.role : filter.field })}
      >✕</button>
    </span>
  );
}

/**
 * Every filter in force, in one row above the KPIs: the dashboard's, each chart's own, and a selection
 * made by clicking or brushing a chart. Each can be removed alone; Clear all removes every one.
 */
function FilterBar({ tiles, brushed }: { tiles: { id: string; title: string; filters: Filter[] }[]; brushed: boolean }) {
  const dashboard = useApp((s) => s.history.present.layout.filters) ?? NO_FILTERS;
  if (!dashboard.length && !tiles.length && !brushed) return null;
  const clearAll = () => {
    if (dashboard.length || tiles.length) void run('filter.clear', { on: 'all' });
    dashboardFilter.reset();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-line bg-[#f7f6f2] px-3 py-2 text-xs">
      <span className="font-medium text-ink">Filtered</span>
      {dashboard.length > 0 && (
        <span className="flex flex-wrap items-center gap-1">
          <span className="text-muted">Whole dashboard:</span>
          {dashboard.map((f, i) => <FilterChip key={i} on="dashboard" filter={f} />)}
        </span>
      )}
      {tiles.map((t) => (
        <span key={t.id} className="flex flex-wrap items-center gap-1">
          <span className="text-muted">{t.title}:</span>
          {t.filters.map((f, i) => <FilterChip key={i} on={t.id} filter={f} />)}
        </span>
      ))}
      {brushed && (
        <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-line bg-white px-2 py-0.5 text-[11px]" title={`Selected on a chart, not saved: ${filterWhere()}`}>
          Selection on a chart
          <button aria-label="Clear the selection" title="Clear the selection" className="cursor-pointer text-muted hover:text-ink" onClick={() => dashboardFilter.reset()}>✕</button>
        </span>
      )}
      <button className="ml-auto cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" onClick={clearAll}>Clear all</button>
    </div>
  );
}

function Kpis({ version, pack, kpis, view }: { version: number; pack: DomainPack; kpis: Kpi[]; view: string }) {
  const [values, setValues] = useState<Record<string, unknown> | null>(null);
  const key = JSON.stringify(kpis);
  useEffect(() => {
    let alive = true;
    const run = async () => {
      const where = filterWhere();
      const select = kpis.map((k, i) => `${k.sql} AS k${i}`).join(', ');
      const [r] = await query(`SELECT ${select} FROM "${view}" ${where}`, where || view !== pack.viewName ? 'KPIs (filtered)' : 'KPIs');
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
  }, [version, key, view]);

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
