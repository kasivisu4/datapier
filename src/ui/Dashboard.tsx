import type * as React from 'react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { brief as currentBrief, fieldTypes, inOneStep, tileShape, tileSpec, useApp, usePack, useTiles, viewFor, type TileData } from '../app/store';
import { optionLabel } from '../core/brief';
import type { BriefField } from '../core/types';
import { checkFilter, describeFilter, filterColumn, filterValues, type Filter } from '../core/filter';
import { reduceLayout, type Tile } from '../core/layout';
import { drawnSpec, settingsOf, valueChannel, type ChartSpec, type Note } from '../core/chartSpec';
import { run, suggestionsFor } from '../tools';
import { Questions } from './Chat';
import { columnOf, firstChart } from '../core/chartEdit';
import type { Suggestion, TileFacts } from '../core/tileFacts';
import { buildSpec, drawFactsOf, type DrawFacts } from '../spec/buildSpec';
import { COLUMNS, GAP, placesOf, ROW, settle, type Box, type Cell, type Frame, type Grid } from '../spec/arrange';
import { autoTitle } from '../spec/compile';
import type { DomainPack, Kpi } from '../core/pack';
import type { EditContext } from '../core/chartEdit';
import { predicateSql, query } from '../engine/duckdb';
import { ChartEditor, EditButton } from './ChartEditor';
import { AutoChart, dashboardFilter, MosaicChart, tableKind } from './Charts';
import { ListChart } from './ListChart';
import { clauseWords, kpiContext } from '../core/selectionWords';
import { partName, zoomable, zoomsOf, zoomStep, type Part, type Zoom } from '../core/drill';
import { Button, Card, CheckBadge, cx, Tag, type CardTile } from './primitives';
import { useArranging } from './drag';
import { int, money, pct } from './format';
import { readable } from '../core/number';
import { redraftChanges } from '../core/brief';
import { pickQuestions } from '../core/questions';
import { Shimmer } from './Sketch';
import { useWidth } from './width';

const formatKpi = (v: unknown, f: Kpi['format']) => (f === 'int' ? int(Number(v)) : f === 'money' ? money(Number(v)) : f === 'pct' ? pct(Number(v)) : v == null ? '–' : readable(Number(v)));

export function filterWhere(): string {
  const p = dashboardFilter.predicate(null);
  const parts = (Array.isArray(p) ? p : [p]).filter((x) => x != null && x !== true && x !== '').map(predicateSql);
  return parts.length ? `WHERE ${parts.map((x) => `(${x})`).join(' AND ')}` : '';
}

/** A stable empty value, so memos don't recompute every render. */
const NO_OVERALLS: Record<string, number> = {};
const NO_FILTERS: Filter[] = [];
const NO_HIGHLIGHTS: Record<string, string[]> = {};

/** What `buildSpec` needs besides the Brief and the Layout. The dashboard and the Spec panel share it, so they draw the same charts. */
export function useChartInputs() {
  const brief = useApp((s) => s.history.present.brief);
  const profile = useApp((s) => s.profile);
  const tileFacts = useApp((s) => s.tileFacts);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fields = useMemo(() => fieldTypes(), [profile, brief]);
  // What each chart needs to know about its data to draw readable axes and labels.
  const highlights = useApp((s) => s.highlights) ?? NO_HIGHLIGHTS;
  const drawFacts = useMemo(() => {
    const out: Record<string, DrawFacts> = Object.fromEntries(Object.entries(tileFacts).map(([id, f]) => [id, drawFactsOf(f)]));
    // Highlights by rank pick their categories from the data; the store keeps them current.
    for (const [id, ranked] of Object.entries(highlights)) out[id] = { ...out[id], ranked };
    return out;
  }, [tileFacts, highlights]);
  // Filtered views: each chart reads the view its Filters made, once the store has made it.
  const views = useApp((s) => s.views);
  return { drawFacts, fields, views };
}

/** Measures what each card holds besides its plot: the header, and the words under the chart. It doesn't depend on the plot's height. */
function useChrome(grid: React.RefObject<HTMLDivElement | null>, ids: string, set: React.Dispatch<React.SetStateAction<Record<string, number>>>) {
  useEffect(() => {
    if (!grid.current) return;
    const measure = () => {
      const now: Record<string, number> = {};
      for (const card of grid.current?.querySelectorAll<HTMLElement>(':scope > [data-tile]') ?? []) {
        const plot = card.querySelector<HTMLElement>('[data-plot]'), body = card.querySelector<HTMLElement>(':scope > [data-body]');
        if (plot && body) now[card.dataset.tile!] = Math.round(body.offsetTop + body.offsetHeight - plot.offsetHeight) + 2;
      }
      set((was) => (Object.keys(now).some((k) => Math.abs((was[k] ?? 0) - now[k]) > 1) ? { ...was, ...now } : was));
    };
    const seen = new ResizeObserver(measure);
    for (const body of grid.current.querySelectorAll(':scope > [data-tile] > [data-body]')) seen.observe(body);
    return () => seen.disconnect();
  }, [grid, ids, set]);
}

const placeOf = (b: Box) => ({ gridColumn: `${b.x + 1} / span ${b.w}`, gridRow: `${b.y + 1} / span ${b.h}` });

/** @guide arrange 30 Hide and bring back
 * [[Hide tile]] is in the chart's editor. Hidden charts are listed under the dashboard; click one to show it again.
 */

export function Dashboard() {
  const brief = useApp((s) => s.history.present.brief);
  const built = useApp((s) => s.built);
  const version = useApp((s) => s.viewVersion);
  const checks = useApp((s) => s.checks);
  const measuring = useApp((s) => s.measuring);
  const tiles = useTiles();
  const tileData = useApp((s) => s.tileData);
  const selected = useApp((s) => s.selectedTile);
  // Suggestions read the Tile facts; subscribing here redraws when they arrive.
  const tileFacts = useApp((s) => s.tileFacts);
  // Each Tile's full Chart spec and its hand settings, read once per change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const specs = useMemo(() => new Map(tiles.map((t) => [t.id, tileSpec(t)])), [tiles, brief]);
  const settings = (t: { id: string }) => settingsOf(specs.get(t.id)!);
  const suggestions = useMemo(() => new Map(tiles.map((t) => [t.id, suggestionsFor(t)])), [tiles, tileFacts]);
  const fixable = [...suggestions.entries()].filter(([id, list]) => list.some((x) => x.patch) && !specs.get(id)?.look?.hidden).length;
  const filterActive = useApp((s) => s.filterActive);
  const zooms = useMemo(() => zoomsOf([...specs].map(([id, spec]) => ({ id, spec })), { brief, fields: fieldTypes() }), [specs, brief]);
  const pack = usePack();
  const [ref, width] = useWidth<HTMLDivElement>();
  // Round the width so small resizes don't redraw every chart.
  const w = Math.floor(width / 20) * 20;
  const { drawFacts, fields, views } = useChartInputs();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const inputs = useMemo(() => ({ drawFacts, fields }), [drawFacts, fields, views, brief]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const editContext = useMemo<EditContext>(() => ({ brief, measures: pack.measures(brief), fields, derived: pack.derivedColumns }), [brief, pack, fields]);
  /** The chart whose editor is open. */
  const [editing, setEditing] = useState<{ id: string; tab: 'prompt' | 'axes' } | null>(null);
  /** `at`: the empty space it goes in. Left out, it goes to the first one, or the end. */
  const addChart = async (at?: Box) => {
    const ctx = editContext;
    const spec = firstChart(ctx);
    if (!spec) return;
    const before = arranging.shown();
    const id = await inOneStep(async () => {
      const r = await run('chart.create', { title: autoTitle(spec, ctx) ?? 'New chart', spec });
      if (!r.ok) return null;
      const made = (r.result as { tile: string }).tile;
      if (at) await arranging.save(settle([...before, { id: made, x: at.x, y: at.y, w: at.w, h: Math.max(6, Math.min(at.h, 14)) }]));
      return made;
    });
    if (!id) return;
    setEditing({ id, tab: 'axes' });
    requestAnimationFrame(() => document.querySelector(`[data-tile="${id}"]`)?.scrollIntoView({ block: 'center' }));
  };
  const overalls = useApp((s) => s.overalls) ?? NO_OVERALLS;
  // While a chart is dragged or resized, the dashboard is drawn as it would be after letting go.
  const [preview, setPreview] = useState<Grid | null>(null);
  const placed = useMemo(() => (preview ? reduceLayout({ tiles }, { type: 'arrange', tiles: placesOf(preview) }, tiles).tiles : tiles), [tiles, preview]);
  // What each card needs besides its plot: the rest of its height is the chart's.
  const [chrome, setChrome] = useState<Record<string, number>>({});
  const { charts, cells, slots, failed: broken = [] } = useMemo(() => buildSpec(pack, brief, placed, w, drawFacts, fields, viewFor, chrome),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pack, brief, placed, w, drawFacts, fields, views, chrome]);
  const failedById = useMemo(() => new Map(broken.map((f) => [f.id, f])), [broken]);
  const chartById = useMemo(() => new Map(charts.map((c) => [c.id, c])), [charts]);
  const titles = useMemo(() => new Map(pack.charts(brief).map((c) => [c.id, c.title])), [pack, brief]);
  const kpis = useMemo(() => pack.kpis(brief), [pack, brief]);

  const arranging = useArranging({ slots, cells, width: w, setPreview });
  const shownIds = cells.map((c) => c.id);
  useChrome(arranging.grid, built ? shownIds.join() : '', setChrome);

  if (!built) return null;

  const tileById = new Map(tiles.map((t) => [t.id, t]));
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
        {zooms.map((z) => <ZoomChip key={z.tile} zoom={z} title={chartById.get(z.tile)?.title ?? 'A chart'} />)}
        {fixable > 0 && (
          <Button size="sm" variant="ghost" onClick={() => void run('tile.applySuggestions', {})} title="Apply every suggested readability fix. One Undo reverts them all.">
            Apply suggested fixes ({fixable} tile{fixable > 1 ? 's' : ''})
          </Button>
        )}
        <Button size="sm" onClick={() => void addChart()} title="Add a chart, then choose what it shows">+ Add chart</Button>
      </div>

      <FilterBar
        tiles={visible.flatMap((t) => (specs.get(t.id)?.filter?.length ? [{ id: t.id, title: settings(t).title || titles.get(t.id) || 'Chart', filters: specs.get(t.id)!.filter! }] : []))}
      />

      {unsettled.length > 0 && (
        <Assumptions>
          These numbers rest on assumptions you have not confirmed
          {assumed.length > 0 && <>: {assumed.map((f) => f.label.toLowerCase()).join('; ')}</>}
          {assumedColumns > 0 && <>{assumed.length > 0 ? ', plus ' : ': '}{assumedColumns} column mapping{assumedColumns > 1 ? 's' : ''} (see the Brief)</>}.
        </Assumptions>
      )}
      <DraftOffer />

      <Kpis version={version} pack={pack} kpis={kpis} view={views?.shown || pack.viewName} />

      {/* Places, widths and heights all come from `arrange`. */}
      <div ref={arranging.grid} className="relative grid" style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`, gridAutoRows: ROW, gap: GAP }}>
        {cells.map((cell) => {
          const t = tileById.get(cell.id)!;
          const menu = <><EditButton onClick={() => setEditing({ id: t.id, tab: 'prompt' })} /></>;
          const isSelected = selected === t.id;
          const ring = cx(isSelected && 'ring-1 ring-ink', arranging.moving === t.id && 'landing');
          const tile = { id: t.id, grab: arranging.grab(t.id), place: placeOf(cell.box), edges: arranging.edges(t.id) };
          const badge = <SuggestionBadge tile={t.id} list={suggestions.get(t.id) ?? []} />;
          if (t.source.kind === 'sql' || t.source.kind === 'answer') return <DataTile key={t.id} tile={t} card={tile} data={tileData[t.id]} cell={cell} filterActive={filterActive} menu={<>{badge}{menu}</>} className={ring} selected={isSelected} />;
          const broken = failedById.get(t.id);
          if (broken) return <FailedTile key={t.id} card={tile} failure={broken} className={ring} menu={menu} />;
          const c = chartById.get(t.id);
          if (!c) return null;
          const unsettled = c.uses.filter((u) => brief.fields[u] && brief.fields[u].status !== 'confirmed');
          return (
            <Card
              key={t.id} className={ring} tile={tile}
              title={<SelectTitle id={t.id} selected={isSelected}>{c.title}</SelectTitle>}
              right={<>{unsettled.length ? <span role="img" aria-label={`${unsettled.length} assumed`} title={`Rests on ${unsettled.length} thing${unsettled.length > 1 ? 's' : ''} you haven't confirmed: ${unsettled.map((u) => brief.fields[u].label.toLowerCase()).join('; ')}`} className="h-1.5 w-1.5 rounded-full bg-mark" /> : null}{badge}{menu}</>}
            >
              {/* Anything extra goes under the chart, so the plots in a row start at the same height. */}
              {c.query ? (
                // Number and table charts are drawn from rows, not a Mosaic plot.
                !tileData[t.id] ? <p className="text-xs text-muted">Running…</p>
                  : tileData[t.id].error ? <p className="text-xs text-bad">{tileData[t.id].error}</p>
                    : <div data-plot className="overflow-auto" style={{ height: cell.frame.height }}><AutoChart rows={tileData[t.id].rows} columns={tileData[t.id].columns} kind={tableKind(specs.get(t.id)?.mark)} width={cell.width} frame={cell.frame} /></div>
              ) : c.list ? (
                <ListChart list={c.list} frame={cell.frame} hue={specs.get(t.id)?.look?.hue} version={version} />
              ) : (
                <ZoomChart tile={t.id} of={specs.get(t.id)!} words={specs.get(t.id)?.mark === 'histogram' ? histogramWords(nameOfX(specs.get(t.id)!), tileFacts[t.id], filterActive) : undefined} ctx={editContext} spec={c.spec} version={version} wait={measuring && !tileFacts[t.id]} width={cell.width} frame={cell.frame} />
              )}
              <LineLegend spec={drawnSpec(specs.get(t.id)!)} overall={overalls[t.id]} per={tileShape(t)?.overall?.per} />
              {!!specs.get(t.id)?.filter?.length && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <span className="text-[11px] text-muted">This chart only:</span>
                  {specs.get(t.id)!.filter!.map((f, i) => <FilterChip key={i} on={t.id} filter={f} />)}
                </div>
              )}
              {c.cutOff && <p className="mt-1.5 text-[11px] text-muted">{c.cutOff}</p>}
              {c.shown != null && c.total != null && c.shown < c.total && (
                <p className="mt-1.5 text-[11px] text-muted">
                  The {c.shown} largest of {c.total.toLocaleString('en-US')} categories.{' '}
                  <button className="cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => void run('tile.topN', { tile: t.id })}>Show all</button>
                </p>
              )}
            </Card>
          );
        })}
        {/* An empty space shows itself while a chart is being moved, and takes a new one otherwise. */}
        {arranging.holes.map((h) => (
          <div key={`${h.x}-${h.y}`} data-hole style={placeOf(h)} className={cx('group/hole flex items-center justify-center rounded-xl border border-dashed text-xs transition-colors', arranging.moving ? 'border-edge bg-faint' : 'border-transparent hover:border-line')}>
            {!arranging.busy && <Button size="sm" variant="ghost" className="opacity-0 focus-visible:opacity-100 group-hover/hole:opacity-100" title="Add a chart in this space, or drag one here" onClick={() => void addChart(h)}>+ Add a chart here</Button>}
          </div>
        ))}
      </div>

      {editing && shownIds.includes(editing.id) && (
        <ChartEditor
          key={editing.id} tile={tileById.get(editing.id)!} start={editing.tab} close={() => setEditing(null)}
          title={chartById.get(editing.id)?.title ?? failedById.get(editing.id)?.title ?? settings({ id: editing.id }).title ?? 'Chart'} data={tileData[editing.id]} inputs={inputs}
          drawn={{ ...chartById.get(editing.id), longestLabel: drawFacts[editing.id]?.longestLabel, categories: drawFacts[editing.id]?.categories }}
          before={shownIds[shownIds.indexOf(editing.id) - 1]} after={shownIds[shownIds.indexOf(editing.id) + 1]}
        />
      )}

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
    </div>
  );
}

/**
 * The charts are first drawn with columns picked by fixed rules. A connected model reads the column names too, and
 * when it would pick others, it says so here in one line, since using them changes the charts.
 */
function DraftOffer() {
  const draft = useApp((s) => s.draft);
  const brief = useApp((s) => s.history.present.brief);
  const [open, setOpen] = useState(false);
  if (!draft) return null;
  // Nothing to decide while it writes: the charts are already drawn, and most drafts change nothing.
  if (draft.status === 'writing') return null;
  const changes = redraftChanges(brief, draft.fields);
  if (!changes.length) return null;
  const words = (f: BriefField | null) => (f ? optionLabel(f) : 'Not set');
  return (
    <section aria-label="The model's suggestions" className="rounded-lg border border-line px-3 py-2 text-xs">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-ink-2">These first charts came from fixed rules, so you didn't have to wait. {draft.model} has now read your columns too, and suggests {changes.length === 1 ? 'a different choice for one column or definition' : `different choices for ${changes.length} columns or definitions`}. Your charts stay as they are unless you use {changes.length === 1 ? 'it' : 'them'}.</p>
        <button aria-expanded={open} className="shrink-0 cursor-pointer font-medium underline underline-offset-2" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Review'}</button>
      </div>
      {open && (
        <div className="mt-2 border-t border-line pt-2">
          <ul className="space-y-1 text-ink-2">
            {changes.map(({ field, from }) => <li key={field.id} title={field.reason}>{field.label}: now {words(from)}, suggested <b className="font-medium text-ink">{words(field)}</b></li>)}
          </ul>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="primary" onClick={() => void run('brief.useDraft', {})}>Use {changes.length === 1 ? 'it' : 'them'}</Button>
            <Button size="sm" onClick={() => void run('brief.keep', {})}>Keep mine</Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** What isn't confirmed, and the few questions that would settle what matters most. Answering is never required. */
function Assumptions({ children }: { children: ReactNode }) {
  const brief = useApp((s) => s.history.present.brief);
  const mode = useApp((s) => s.mode);
  const skipped = useApp((s) => s.skipped);
  const weighing = useApp((s) => s.weighing);
  const [open, setOpen] = useState(false);
  const n = useMemo(() => pickQuestions(brief, mode, new Set(skipped)).length, [brief, mode, skipped]);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
        <p className="min-w-0 flex-1">{children}</p>
        {/* Which ones matter is known only once each has been tried on the data. */}
        {n > 0 && (!weighing || open) && <button aria-expanded={open} className="shrink-0 cursor-pointer font-medium underline underline-offset-2" onClick={() => setOpen(!open)}>{open ? 'Close' : `Answer ${n} question${n > 1 ? 's' : ''}`}</button>}
      </div>
      {open && n > 0 && <Questions />}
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
        className={cx('cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-medium', fixes ? 'bg-wash text-ink-2 hover:bg-wash' : 'bg-warn-soft text-warn')}
        title="Ways to make this chart easier to read"
      >
        {fixes ? `${fixes} fix${fixes > 1 ? 'es' : ''}` : 'Note'}
      </button>
      {open && (
        <div className="absolute right-0 top-6 z-20 w-72 space-y-1.5 rounded-lg border border-line bg-panel p-2 text-[11px] shadow-lg">
          {list.map((x) => (
            <div key={x.id} className={cx('flex items-start gap-2 rounded px-2 py-1.5', x.patch ? 'bg-faint' : 'bg-warn-soft text-warn')}>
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

function DataTile({ tile, card, data, cell, filterActive, menu, className, selected }: { tile: Tile; card: CardTile; data?: TileData; cell: Cell; filterActive: boolean; menu: ReactNode; className?: string; selected: boolean }) {
  const sqlTile = tile.source.kind === 'sql';
  const dashboardFiltered = useApp((s) => !!s.views?.shown);
  const unfiltered = dashboardFiltered && (sqlTile || !data?.where);
  return (
    <Card
      className={className} tile={card}
      tone={sqlTile ? 'dashed' : undefined}
      title={<SelectTitle id={tile.id} selected={selected}>{tile.patch.title ?? (sqlTile ? 'SQL tile' : 'Answer')}</SelectTitle>}
      right={<>{sqlTile ? <CheckBadge status="nobrief" /> : <Tag tone="accent">From Q&A</Tag>}{menu}</>}
    >
      {!data ? <p className="text-xs text-muted">Running…</p> : data.error ? <p className="text-xs text-bad">{data.error}</p> : <div data-plot className="overflow-auto" style={{ height: cell.frame.height }}><AutoChart rows={data.rows} columns={data.columns} kind={tableKind(tile.patch.mark)} width={cell.width} frame={cell.frame} /></div>}
      {<p aria-hidden={!filterActive} className={cx('mt-2 text-[11px] text-warn', !filterActive && 'invisible')}>A selection on a chart does not apply to this tile.</p>}
      {unfiltered && <p className="mt-2 text-[11px] text-warn">{sqlTile ? 'Dashboard filters do not apply to your SQL tile.' : 'Not filtered: this answer reads the raw table.'}</p>}
      {sqlTile && <p className="mt-2 text-[11px] text-muted">Your SQL decides what this shows. The Brief's Checks do not cover it.</p>}
    </Card>
  );
}

const EACH = { year: 'years', quarter: 'quarters', month: 'months', week: 'weeks', day: 'days' } as const;

/**
 * A chart that can be zoomed in on: a year into its months, a bar of a histogram into narrower ones. Under it,
 * where you are and the way back, or how to zoom in, or a button for what is selected on it.
 */
function ZoomChart({ tile, of, ctx, words, ...chart }: { tile: string; of: ChartSpec; words?: string; ctx: EditContext; spec: Record<string, unknown>; version: number; wait: boolean; width: number; frame: Frame }) {
  const [picked, setPicked] = useState<Part | null>(null);
  const drop = useRef<(() => void) | undefined>(undefined);
  const [error, setError] = useState('');
  const where = zoomable(of, ctx);
  const steps = of.drill ?? [];
  const go = async (args: Part | { keep: number }) => {
    // Kept now: by the time this is done, the chart has been drawn again.
    const letGo = drop.current;
    const r = await run('chart.zoom', { tile, ...('keep' in args ? args : { min: String(args.min), max: String(args.max) }) });
    setError(r.ok ? '' : r.error);
    if (!r.ok) return;
    // What was selected is what every chart shows now, so the selection has nothing left to do.
    letGo?.();
    setPicked(null);
  };
  const same = (a: Part | null, b: Part | null) => a?.min === b?.min && a?.max === b?.max;
  const next = picked && where ? zoomStep(of, picked, ctx) : null;
  const unit = where?.unit;
  // Days are as far as dates go, and quarters when that is all the file has.
  const deeper = !!where && (unit === null || !!where.into);
  const hands = where ? {
    where,
    onPick: (p: Part | null, letGo?: () => void) => { drop.current = letGo; setPicked((was) => (same(was, p) ? was : p)); },
    zoom: (p: Part) => { if (zoomStep(of, p, ctx)) void go(p); },
  } : undefined;
  const hint = `${words ? `${words} ` : ''}${deeper ? `Double-click a ${unit ?? 'bar'} to see ${unit === null ? 'inside it' : `its ${EACH[where!.into!]}`}.` : ''}`;
  const crumb = 'cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink';
  return (
    <>
      <MosaicChart {...chart} hands={hands} />
      {(steps.length > 0 || next || deeper || words || error) && (
        <div className="mt-0.5 flex h-5 items-center whitespace-nowrap gap-x-1.5 gap-y-1 text-[11px] text-muted">
          {steps.length > 0 && (
            <nav aria-label="Zoomed in" className="flex flex-wrap items-center gap-x-1.5">
              <button className={crumb} onClick={() => void go({ keep: 0 })}>{unit === null ? 'All values' : 'All dates'}</button>
              {steps.map((s, i) => (
                <span key={i} className="flex items-center gap-x-1.5">
                  <span aria-hidden>›</span>
                  {i < steps.length - 1 ? <button className={crumb} onClick={() => void go({ keep: i + 1 })}>{partName(s)}</button> : <b className="font-medium text-ink">{partName(s)}</b>}
                </span>
              ))}
            </nav>
          )}
          {steps.length > 0 && unit && unit !== 'each' && <span>by {unit}</span>}
          {next ? <Button size="sm" className="h-5! truncate" onClick={() => void go(picked!)}>Zoom in to {partName(next)}</Button>
            : (words || deeper) && <span className="truncate" title={hint}>{steps.length > 0 && '· '}{words ?? hint}</span>}
          {error && <span role="alert" className="text-bad">{error}</span>}
        </div>
      )}
    </>
  );
}

/** The column a histogram is of. */
const nameOfX = (spec: ChartSpec) => columnOf(spec.x, currentBrief()) ?? 'the values';

/** How to read a histogram, in words: people know bars per category better than bars per range. */
function histogramWords(name: string, facts: TileFacts | undefined, filterActive: boolean): string {
  const f = facts?.kind === 'distribution' && !filterActive ? facts : undefined;
  return `Taller bar, more rows with ${name} in that range.${f?.median != null ? ` Half are at ${readable(f.median)} or less.` : ''}`;
}

/** Labels for a chart's lines, under it: "- - Target · 13.7". The average line carries its own label, on the chart. A line's number is the one it was given, never typed text. */
function LineLegend({ spec, overall, per }: { spec?: ChartSpec; overall?: number; per?: string }) {
  if (!spec) return null;
  const lines = (spec.notes ?? []).filter((n): n is Extract<Note, { kind: 'line' }> => n.kind === 'line');
  const v = valueChannel(spec);
  const relative = !!(v && spec[v]?.relative);
  const num = (x: number) => readable(x);
  // Every number here comes from the data (the overall value) or from where a line was asked to sit.
  const at = overall == null ? '' : ` · ${num(overall)}`;
  const items: { key: string; text: string; stroke: string; dash?: string }[] = [];
  const named = lines.find((l) => l.value === 'overall')?.label;
  if (relative) items.push({ key: 'zero', text: `${named ?? `Zero is the ${per ? `average per ${per}` : 'overall value'}`}${at}`, stroke: 'var(--color-ink-2)' });
  lines.forEach((l, i) => l.value !== 'overall' && items.push({ key: `l${i}`, text: `${l.label} · ${num(l.value)}`, stroke: 'var(--color-ink)', dash: '6,3' }));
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

/**
 * A chart that can't be drawn says why, and keeps the change: it works again if what it needs comes back.
 * A spec mistake offers Reset; a missing field also offers Hide.
 */
function FailedTile({ failure, card, className, menu }: { card: CardTile; failure: { id: string; title: string; error: string; missing?: string }; className?: string; menu: ReactNode }) {
  return (
    <Card className={className} tile={card} tone="dashed" title={failure.title} right={menu}>
      <p className="text-xs text-ink-2">{failure.missing ? `This chart needs ${failure.missing}, which this data doesn't have right now.` : 'This chart can\'t be drawn as it is.'}</p>
      <p className="mt-1 text-[11px] text-muted">{failure.error}</p>
      <div className="mt-2 flex gap-1.5">
        <Button size="sm" onClick={() => void run('tile.reset', { tile: failure.id })}>Reset to default</Button>
        <Button size="sm" variant="ghost" onClick={() => void run('tile.hide', { tile: failure.id, hidden: 'yes' })}>Hide</Button>
      </div>
    </Card>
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
    <span title={hover} className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]', problem ? 'border-warn text-warn line-through' : 'border-line bg-panel text-ink')}>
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
 * Every saved filter in force, in one row above the KPIs: the dashboard's and each chart's own. A selection
 * made by clicking or brushing a chart is in the row above, which is always there: a bar that appears in the
 * middle of a drag would push the chart out from under the pointer. Each can be removed alone; Clear all removes every one.
 */
function FilterBar({ tiles }: { tiles: { id: string; title: string; filters: Filter[] }[] }) {
  const dashboard = useApp((s) => s.history.present.layout.filters) ?? NO_FILTERS;
  if (!dashboard.length && !tiles.length) return null;
  const clearAll = () => {
    if (dashboard.length || tiles.length) void run('filter.clear', { on: 'all' });
    dashboardFilter.reset();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-line bg-faint px-3 py-2 text-xs">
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
      <button className="ml-auto cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" onClick={clearAll}>Clear all</button>
    </div>
  );
}

/** Says that the dashboard shows only the part one chart is zoomed in on, and goes back out. In the row that is always there, so nothing moves between two double-clicks. */
const ZoomChip = ({ zoom, title }: { zoom: Zoom; title: string }) => (
  <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-ink" title={`Zoomed in on "${title}". Every chart shows only this part.`}>
    Zoomed to {zoom.name}
    <button aria-label="Zoom out" title="Zoom out" className="cursor-pointer text-muted hover:text-ink" onClick={() => void run('chart.zoom', { tile: zoom.tile, keep: 0 })}>✕</button>
  </span>
);

/** Each part of the selection in words: the column it narrows and what was picked. */
const selectionWords = () => dashboardFilter.clauses.filter((c) => c.predicate != null).map((c) => clauseWords(String(c.predicate), c.value));

/**
 * The headline numbers, each with how it compares with all rows once a chart selects some, and under them one line
 * that always says which rows every chart and number shows. It is always there, so nothing moves when a selection starts.
 */
function Kpis({ version, pack, kpis, view }: { version: number; pack: DomainPack; kpis: Kpi[]; view: string }) {
  const [values, setValues] = useState<Record<string, unknown> | null>(null);
  const [all, setAll] = useState<Record<string, unknown> | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const key = JSON.stringify(kpis);
  const select = [...kpis.map((k, i) => `${k.sql} AS k${i}`), 'count(*) AS n'].join(', ');
  useEffect(() => {
    let alive = true;
    void query(`SELECT ${select} FROM "${view}"`, view !== pack.viewName ? 'KPIs (filtered)' : 'KPIs').then((r) => { if (alive) setAll(r[0]); });
    const run = async () => {
      const where = filterWhere();
      setPicked(where ? selectionWords() : []);
      if (!where) {
        useApp.setState({ filterActive: false });
        setValues(null);
        return;
      }
      const [r] = await query(`SELECT ${select} FROM "${view}" ${where}`, 'KPIs (selected)');
      if (alive) setValues(r);
      useApp.setState({ filterActive: true });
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

  const now = values ?? all;
  const n = (r: Record<string, unknown> | null, k: string) => (r?.[k] == null ? null : Number(r[k]));
  const rows = n(now, 'n'), allRows = n(all, 'n');
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k, i) => {
          const context = values ? kpiContext(k.sql, n(values, `k${i}`), n(all, `k${i}`)) : null;
          return (
            <div key={k.label} className="kpi">
              <div className="text-[11px] text-muted">{k.label}</div>
              <div className="mt-0.5 truncate text-xl font-semibold tabular-nums" title={now ? String(now[`k${i}`] ?? '') : undefined}>{now ? formatKpi(now[`k${i}`], k.format) : <Shimmer className="w-24" />}</div>
              <div className="mt-0.5 truncate text-[11px] tabular-nums text-muted">
                {!context ? 'All rows'
                  : 'share' in context ? `${pct(context.share, 1)} of ${formatKpi(all?.[`k${i}`], k.format)}`
                    : <>{context.change >= 0 ? '▲' : '▼'} {k.format === 'pct' ? `${Math.abs(context.change).toFixed(2)} pts` : formatKpi(Math.abs(context.change), k.format)} vs {formatKpi(all?.[`k${i}`], k.format)} for all rows</>}
              </div>
            </div>
          );
        })}
      </div>
      <div className={cx('flex min-h-8 items-center gap-2 rounded-md border px-3 py-1.5 text-xs', values ? 'border-edge bg-wash' : 'border-line bg-panel')} role="status">
        {values && rows != null && allRows ? (
          <>
            <span className="min-w-0 truncate" title={`Selected on a chart, not saved: ${filterWhere()}`}><b className="tabular-nums">{int(rows)}</b> of {int(allRows)} rows ({pct((100 * rows) / allRows, 1)}) · {picked.join(' · ')}</span>
            <button aria-label="Clear the selection" className="ml-auto shrink-0 cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => dashboardFilter.reset()}>Clear selection</button>
          </>
        ) : (
          <span className="min-w-0 truncate text-ink-2">{allRows != null ? <><b className="tabular-nums">{int(allRows)}</b> rows. </> : null}Click bars or ticks, or drag across a line or a histogram, to narrow every chart and number. Double-click a date or a histogram bar to zoom in.</span>
        )}
      </div>
    </div>
  );
}
