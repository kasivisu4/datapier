import { isChecked } from '../app/products';
import { useFilterLink } from '../app/filterLink';
import type * as React from 'react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { brief as currentBrief, fieldTypes, inOneStep, inspect, letGo, narrowing, openAnswers, selectTile, sourceShownFor, tileShape, tileSpec, useApp, usePack, useTiles, viewFor, type TileData } from '../app/store';
import { partWords } from '../core/chartParts';
import { isAssumed, optionLabel } from '../core/brief';
import type { BriefField } from '../core/types';
import { checkFilter, filterColumn, filterSays, filterValues, type Filter } from '../core/filter';
import { blockWords, isBlock, isChanged, reduceLayout, type Tile } from '../core/layout';
import type { ShownTakeaway } from '../core/takeaway';
import { BlockTile, DownloadMenu, CardMenu, ChartInfo, ChartTakeaway, DashboardMenu, DashboardTitle, TrustStatus, IconButton, NewBlock } from './Blocks';
import { focusPrompt } from './PromptBox';
import { ReadingFoot, ReadingTitle, SuggestedMark } from './Reading';
import { WhatsRunning } from './Running';
import { ControlBar, FilterRail, FilterStrip, FilterTab } from './Filters';
import { crowded, FILTERS_KEY, railShown, railStart, toggleRail, type Rail } from './rail';
import { narrowedBy, staysHere } from '../core/questionSpec';
import { FilteredBadge } from './FilteredBadge';
import { ChartThreads, useDiscussable } from './Discussion';
import { drawnSpec, settingsOf, valueChannel, type ChartSpec, type Note } from '../core/chartSpec';
import { goalsOf } from '../core/setup';
import { roleIn, seesBuild, useWorkspace } from '../app/person';
import { run, shortWords, suggestionsFor } from '../tools';
import { Maturing, Questions } from './Chat';
import { columnOf, firstChart } from '../core/chartEdit';
import type { Suggestion, TileFacts } from '../core/tileFacts';
import { buildSpec, drawFactsOf, type DrawFacts } from '../spec/buildSpec';
import { CHROME, COLUMNS, GAP, placesOf, ROW, settle, type Box, type Cell, type Frame, type Grid } from '../spec/arrange';
import { autoTitle } from '../spec/compile';
import type { EditContext } from '../core/chartEdit';
import { ChartInspector, ChartSourcePanel, EditButton, SpecDialog, noteArgs } from './ChartEditor';
import { ChartWords, type Words } from './ChartWords';
import type { PartHands } from './parts';
import { AutoChart, dashboardFilter, MosaicChart, tableKind } from './Charts';
import { ListChart } from './ListChart';
import { ShareTable } from './ShareTable';
import { Kpis, selectedSql, selectionWords, type Picked } from './Kpis';
import { partName, zoomable, zoomsOf, zoomStep, type Part, type Zoom } from '../core/drill';
import { Button, Card, CheckBadge, cx, Tag, type CardTile } from './primitives';
import { useArranging } from './drag';
import { readable } from '../core/number';
import { pickQuestions } from '../core/questions';
import { useTakeaways } from './takeaways';
import { useWidth } from './width';
import { Icon } from './icons';
import { closeIfGone, fullFrame, fullInset, useFullScreen, useFullView } from './fullView';

// Kept up to date with no dashboard on screen too: a question in Brief reads it, and can let go of it there.
dashboardFilter.addEventListener('value', () => {
  const where = selectedSql(), part = useApp.getState().selectedPart;
  useApp.setState({ selection: where ? { where, words: selectionWords().join(' · ') } : null });
  // The bar that was selected no longer is. A table's rows never narrow anything, so theirs stay.
  if (!where && part?.part === 'marks' && !part.still) unpick(part.tile);
});

/** Let go of a part of a chart. The chart stays selected only while its options are open. */
function unpick(tile: string) {
  const s = useApp.getState();
  if (s.selectedTile !== tile) return;
  if (s.inspecting) selectTile(tile); else letGo();
}

/** A stable empty value, so memos don't recompute every render. */
const NO_OVERALLS: Record<string, number> = {};
const NO_FILTERS: Filter[] = [];
const NO_FIELDS: BriefField[] = [];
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

/** What each card holds besides its plot, in pixels, and how much of that is its header. */
interface Measured { all: Record<string, number>; heads: Record<string, number> }
const moved = (was: Record<string, number>, now: Record<string, number>) => Object.keys(now).some((k) => Math.abs((was[k] ?? 0) - now[k]) > 1);

/** Measures what each card holds besides its plot: the header, a color legend, and the words under the chart. It doesn't depend on the plot's height. */
function useChrome(grid: React.RefObject<HTMLDivElement | null>, ids: string, set: React.Dispatch<React.SetStateAction<Measured>>) {
  useEffect(() => {
    if (!grid.current) return;
    const measure = () => {
      const now: Record<string, number> = {}, heads: Record<string, number> = {};
      for (const card of grid.current?.querySelectorAll<HTMLElement>(':scope > [data-tile]') ?? []) {
        // A chart filling the window is drawn for the window: its card says nothing about its place in the grid.
        if (card.dataset.full !== undefined) continue;
        // A block is only its words: their height is all the room it needs.
        const words = card.dataset.block && card.querySelector<HTMLElement>(':scope > [data-body]');
        if (words) { now[card.dataset.tile!] = words.offsetHeight + (card.offsetHeight - card.clientHeight); continue; }
        const plot = card.querySelector<HTMLElement>('[data-plot]'), body = card.querySelector<HTMLElement>(':scope > [data-body]');
        if (!plot || !body) continue;
        const header = card.querySelector<HTMLElement>(':scope > header');
        // Its own height, not the one it is given to be level with the cards beside it.
        const head = header ? Math.max(...[...header.children].map((e) => (e as HTMLElement).offsetHeight)) + parseFloat(getComputedStyle(header).paddingTop) : 0;
        // The legend is drawn with the plot, but the plot's height doesn't count it.
        const legend = plot.querySelector<HTMLElement>('.legend')?.offsetHeight ?? 0;
        heads[card.dataset.tile!] = Math.round(head);
        now[card.dataset.tile!] = Math.round(body.offsetTop - (header?.offsetHeight ?? 0) + head + body.offsetHeight - plot.offsetHeight + legend) + 2;
      }
      set((was) => (moved(was.all, now) || moved(was.heads, heads) ? { all: { ...was.all, ...now }, heads: { ...was.heads, ...heads } } : was));
    };
    const seen = new ResizeObserver(measure);
    for (const body of grid.current.querySelectorAll(':scope > [data-tile] > [data-body], :scope > [data-tile] > header > *')) seen.observe(body);
    return () => seen.disconnect();
  }, [grid, ids, set]);
}


const placeOf = (b: Box) => ({ gridColumn: `${b.x + 1} / span ${b.w}`, gridRow: `${b.y + 1} / span ${b.h}` });

/** @guide arrange 30 Hide and bring back
 * [[Hide this chart]] is in the chart's ⋯ menu. Hidden charts are listed under the dashboard; click one to show it again.
 */

export function Dashboard({ reading = false, dock = null, status = null, more = null, onDefinitions = () => {} }: { /** On the workspace's line: where the trust and the ⋯ menu go. */ status?: HTMLElement | null; more?: HTMLElement | null; onDefinitions?: () => void; /** Where a chart's options open, beside the page. */ dock?: HTMLElement | null; /** In Brief, to read: nothing here moves, edits or adds a chart. */ reading?: boolean }) {
  const brief = useApp((s) => s.history.present.brief);
  const built = useApp((s) => s.built);
  const version = useApp((s) => s.viewVersion);
  const checks = useApp((s) => s.checks);
  const questions = useQuestions();
  const measuring = useApp((s) => s.measuring);
  const tiles = useTiles();
  const tileData = useApp((s) => s.tileData);
  const selected = useApp((s) => s.selectedTile);
  const selectedPart = useApp((s) => s.selectedPart);
  const focus = useApp((s) => s.focus);
  /** The chart whose options are open beside the page. */
  const inspected = useApp((s) => (s.inspecting && !s.focus && !reading ? s.selectedTile : null));
  /** A chart selected with its options closed: where its numbers come from shows in their place. */
  const sourced = useApp((s) => (reading ? null : sourceShownFor(s)));
  /** Brief with everything but the charts away. A selected chart is lit, the rest step back. */
  const presenting = reading && focus;
  // Suggestions read the Tile facts; subscribing here redraws when they arrive.
  const tileFacts = useApp((s) => s.tileFacts);
  // Each Tile's full Chart spec and its hand settings, read once per change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const specs = useMemo(() => new Map(tiles.map((t) => [t.id, tileSpec(t)])), [tiles, brief]);
  const settings = (t: { id: string }) => settingsOf(specs.get(t.id)!);
  const suggestions = useMemo(() => new Map(tiles.map((t) => [t.id, suggestionsFor(t)])), [tiles, tileFacts]);
  const fixable = [...suggestions.entries()].filter(([id, list]) => list.some((x) => x.patch) && !specs.get(id)?.look?.hidden).length;
  const filterActive = useApp((s) => s.filterActive);
  /** The dashboard's filters in words. They are read from the store, so the tiles stand for the Doc they came from. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const narrowed = useMemo(() => narrowing().says, [tiles, brief]);
  const zooms = useMemo(() => zoomsOf([...specs].map(([id, spec]) => ({ id, spec })), { brief, fields: fieldTypes() }), [specs, brief]);
  const pack = usePack();
  // The filters beside the charts, open or folded in the same place (rail.ts).
  const [railState, setRailState] = useState<Rail>(() => ({ open: railStart(localStorage.getItem(FILTERS_KEY), window.innerWidth), peek: false }));
  const [ref, width] = useWidth<HTMLDivElement>();
  // Round the width so small resizes don't redraw every chart.
  const w = Math.floor(width / 20) * 20;
  const { drawFacts, fields, views } = useChartInputs();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const editContext = useMemo<EditContext>(() => ({ brief, measures: pack.measures(brief), fields, derived: pack.derivedColumns }), [brief, pack, fields]);
  /** The chart whose spec is open as text. */
  const [asSpec, setAsSpec] = useState<string | null>(null);
  /** The kind of block being written, before it is on the grid. */
  const [writing, setWriting] = useState<'heading' | 'plain' | 'callout' | 'note' | null>(null);
  /** The dashboard's own line being written. */
  const [line, setLine] = useState<'title' | 'takeaway' | null>(null);
  /** The questions that settle what matters most are open. */
  const [asking, setAsking] = useState(false);
  /** The chart whose takeaway is being written. */
  const [saying, setSaying] = useState<string | null>(null);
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
    inspect(id);
  };
  // Its options take room from the page, so the chart can end up out of view. It is brought back once the page has settled.
  useEffect(() => {
    if (!inspected) return;
    // On a phone they cover the lower half, so the chart goes to the top.
    const wait = setTimeout(() => cardOf(inspected)?.scrollIntoView({ block: window.innerWidth < 768 ? 'start' : 'nearest' }), 80);
    return () => clearTimeout(wait);
  }, [inspected]);
  // Filters opened over a chart's options stay open while they are; once the options close, the saved choice holds again.
  useEffect(() => { if (!inspected) setRailState((r) => (r.peek ? { ...r, peek: false } : r)); }, [inspected]);
  const overalls = useApp((s) => s.overalls) ?? NO_OVERALLS;
  // While a chart is dragged or resized, the dashboard is drawn as it would be after letting go.
  const [preview, setPreview] = useState<Grid | null>(null);
  const placed = useMemo(() => (reading ? tiles.filter((t) => !(t.source.kind === 'text' && t.source.style === 'note')) : preview ? reduceLayout({ tiles }, { type: 'arrange', tiles: placesOf(preview) }, tiles).tiles : tiles), [tiles, preview, reading]);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [used, setUsed] = useState<number | null>(null);
  const tileRows = useApp((s) => s.tileRows);
  // What each card needs besides its plot: the rest of its height is the chart's.
  const [{ all: chrome, heads }, setChrome] = useState<Measured>({ all: {}, heads: {} });
  const { charts, cells, slots, failed: broken = [] } = useMemo(() => buildSpec(pack, brief, placed, w, drawFacts, fields, viewFor, chrome, undefined, !reading, reading ? undefined : heads),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pack, brief, placed, w, drawFacts, fields, views, chrome, heads, reading]);
  const failedById = useMemo(() => new Map(broken.map((f) => [f.id, f])), [broken]);
  const chartById = useMemo(() => new Map(charts.map((c) => [c.id, c])), [charts]);
  const titles = useMemo(() => new Map(pack.charts(brief).map((c) => [c.id, c.title])), [pack, brief]);
  const kpis = useMemo(() => pack.kpis(brief), [pack, brief]);
  const takeaways = useTakeaways({ tiles, pack, kpis, version });

  const profile = useApp((s) => s.profile), live = !!profile?.live;
  const firstGoal = useMemo(() => (profile ? goalsOf({ brief, pack, profile })[0]?.id : undefined), [brief, pack, profile]);

  const arranging = useArranging({ slots, cells, width: w, setPreview });
  const shownIds = cells.map((c) => c.id);
  // One chart filling the window, if it is still on the dashboard. Leaving the page closes it.
  const wantFull = useFullView((s) => s.tile);
  const full = wantFull && shownIds.includes(wantFull) && !presenting ? wantFull : null;
  const view = useFullScreen(full);
  // Hidden, removed or put away while it filled the window: it doesn't fill it again when it comes back.
  useEffect(() => { if (wantFull && !full) closeIfGone(shownIds, presenting); });
  useEffect(() => () => useFullView.getState().close(), []);
  useChrome(arranging.grid, built ? `${shownIds.join()} ${presenting} ${full}` : '', setChrome);

  // Presenting, → and ← light up one chart after another.
  const stops = shownIds.filter((id) => { const t = tiles.find((x) => x.id === id); return t && !isBlock(t); }).join('\n');
  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!by || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest?.('input, textarea, select')) return;
      const ids = stops.split('\n').filter(Boolean), at = ids.indexOf(useApp.getState().selectedTile ?? '');
      const next = ids[at < 0 ? (by > 0 ? 0 : ids.length - 1) : (at + by + ids.length) % ids.length];
      if (!next) return;
      e.preventDefault();
      selectTile(next);
      cardOf(next)?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting, stops]);

  const discussable = useDiscussable();
  if (!built) return null;

  const tileById = new Map(tiles.map((t) => [t.id, t]));
  const visible = tiles.filter((t) => !settings(t).hidden);
  const hidden = tiles.filter((t) => settings(t).hidden);
  const product = useApp((s) => s.product);
  const unsettled = brief.order.map((id) => brief.fields[id]).filter((f) => isAssumed(f, isChecked(product, f.id)));
  const failed = checks.filter((c) => c.status === 'failed').length;
  const warned = checks.filter((c) => c.status === 'warning').length;
  const unchecked = checks.filter((c) => c.status === 'unchecked').length;

  // The rows of the grid where a chart has a takeaway: the charts beside it keep the same room.
  const levels = new Set(cells.filter((c) => c.id === saying || tileById.get(c.id)?.takeaway || takeaways.own(c.id)).map((c) => c.box.y));

  /** `lead` starts the line under them, `tail` ends it. */
  const chips = <>{zooms.map((z) => <ZoomChip key={z.tile} zoom={z} title={chartById.get(z.tile)?.title ?? 'A chart'} />)}<FilterBar inline tiles={visible.flatMap((t) => (specs.get(t.id)?.filter?.length ? [{ id: t.id, title: settings(t).title || titles.get(t.id) || 'Chart', filters: specs.get(t.id)!.filter! }] : []))} /></>;
  const numbers = (lead?: ReactNode, tail?: ReactNode) => <Kpis lead={lead} tail={tail} filters={reading ? undefined : chips} version={version} pack={pack} kpis={kpis} view={views?.shown || pack.viewName} reading={reading} onPick={setPicked} onRows={setUsed} />;
  const titleFor = (id: string) => chartById.get(id)?.title ?? failedById.get(id)?.title ?? settings({ id }).title ?? titles.get(id) ?? 'Chart';
  /** The definitions behind a chart. Your own SQL and answers have none. */
  const usesOf = (id: string) => chartById.get(id)?.uses.flatMap((u) => (brief.fields[u] ? [brief.fields[u]] : [])) ?? NO_FIELDS;
  const lit = presenting && selected && shownIds.includes(selected) ? selected : null;

  const grid = (
      <div
        ref={arranging.grid} className="relative grid"
        // Presenting, a click anywhere on a chart lights it. What was clicked in it has already been selected.
        onClick={presenting ? (e) => { const id = (e.target as Element).closest<HTMLElement>('[data-tile]:not([data-block])')?.dataset.tile; if (id && id !== useApp.getState().selectedTile) selectTile(id); } : undefined}
        style={{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`, gridAutoRows: ROW, gap: GAP }}>
        {cells.map((cell) => {
          const t = tileById.get(cell.id)!;
          const isSelected = selected === t.id;
          const part = selectedPart?.tile === t.id ? selectedPart : null;
          const ring = cx(isSelected && 'ring-1 ring-select', arranging.moving === t.id && 'landing', lit && !isSelected && 'dimmed');
          const parts: PartHands = { on: part?.part ?? null, pick: (p, name) => (p ? selectTile(t.id, { part: p, name }) : unpick(t.id)) };
          const isFull = full === t.id;
          // At full screen nothing moves or resizes, and the chart is drawn for the window.
          const tile: CardTile = isFull ? { id: t.id, place: placeOf(cell.box), full: true } : reading ? { id: t.id, place: placeOf(cell.box) } : { id: t.id, grab: arranging.grab(t.id), place: placeOf(cell.box), head: cell.head, edges: arranging.edges(t.id, { height: !isBlock(t) }) };
          if (isBlock(t)) return t.source.kind === 'controls'
            ? <ControlBar key={t.id} tile={t.id} source={t.source} card={tile} className={ring} />
            : <BlockTile key={t.id} tile={t} source={t.source} card={tile} className={ring} />;
          const at: Cell = isFull ? { ...cell, ...fullFrame(view, chrome[t.id] ?? CHROME, cell.frame, fullInset(view.width)) } : cell;
          const expand = (
            <button
              type="button" data-expand={isFull ? undefined : ''} data-exit-full={isFull ? '' : undefined}
              aria-label={isFull ? 'Exit full screen' : 'Expand this chart'} title={isFull ? 'Exit full screen (Esc)' : 'Expand this chart'}
              onClick={() => (isFull ? useFullView.getState().close() : useFullView.getState().open(t.id))}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-wash hover:text-ink"
            ><Icon name={isFull ? 'compress' : 'expand'} size={14} /></button>
          );
          // Asking goes to the prompt box, which the full-screen chart covers: it closes first.
          const ask = (then: () => void) => () => { useFullView.getState().close(); if (!isSelected) selectTile(t.id); then(); };
          const chart = t.source.kind === 'brief' || t.source.kind === 'chart';
          const what = part && <span data-part-name className="max-w-40 truncate px-1.5 text-[12px] font-medium text-select" title="Selected on this chart. Esc lets go">{partWords(part)}</span>;
          // A thread on this chart, for a product that has them.
          const discuss = discussable && chart && !isFull && <IconButton icon="callout" label="Discuss this chart" onClick={() => void run('discussion.open', { chart: t.id })} />;
          const menu = presenting ? null : reading ? (
            <>{what}<IconButton icon="ask" label="Ask about this" onClick={ask(() => { openAnswers(true); requestAnimationFrame(focusPrompt); })} />{discuss}{chart && <DownloadMenu tile={t.id} />}{expand}</>
          ) : (
            <>
              {what}
              <IconButton icon="ask" label="Ask about this" onClick={ask(focusPrompt)} />
              {!isFull && <EditButton on={inspected === t.id} onClick={() => (inspected === t.id ? letGo() : inspect(t.id))} />}
              {discuss}
              {expand}
              <SuggestionBadge tile={t.id} list={suggestions.get(t.id) ?? []} />
              <CardMenu tile={t.id} takeaway={!!t.takeaway} changed={isChanged(t)} onTakeaway={() => setSaying(t.id)} onSpec={chart ? () => setAsSpec(t.id) : undefined} />
            </>
          );
          const says = reading ? <ReadingTakeaway takeaway={takeaways.of(t.id)} room={levels.has(cell.box.y)} /> : <ChartTakeaway tile={t.id} takeaway={takeaways.of(t.id)} room={levels.has(cell.box.y)} editing={saying === t.id} onClose={() => setSaying(null)} />;
          if (t.source.kind === 'sql' || t.source.kind === 'answer') return <DataTile key={t.id} tile={t} card={tile} data={tileData[t.id]} narrowed={narrowed} cell={at} filterActive={filterActive} reading={reading} menu={menu} takeaway={says} className={ring} parts={parts} />;
          const broken = failedById.get(t.id);
          if (broken) return <FailedTile key={t.id} card={tile} failure={broken} className={ring} menu={menu} />;
          const c = chartById.get(t.id);
          if (!c) return null;
          const uses = c.uses.flatMap((u) => (brief.fields[u] ? [brief.fields[u]] : []));
          return (
            <Card
              key={t.id} className={ring} tile={tile}
              title={<SelectTitle parts={parts}>{c.title}</SelectTitle>}
              info={<ChartInfo title={c.title} fields={uses} />} takeaway={says} actions={menu}
            >
              {/* Anything extra goes under the chart, so the plots in a row start at the same height. */}
              {c.shares && tileData[t.id]?.sql === c.query && !tileData[t.id].error ? (
                <DrawnRows tile={t.id} height={at.frame.height}><ShareTable shares={c.shares} /></DrawnRows>
              ) : c.query ? (
                // Number and table charts are drawn from rows, not a Mosaic plot.
                !tileData[t.id] || (c.shares && tileData[t.id].sql !== c.query) ? <p className="text-xs text-muted">Running…</p>
                  : tileData[t.id].error ? <p className="text-xs text-bad">{tileData[t.id].error}</p>
                    : <DrawnRows tile={t.id} height={at.frame.height}><AutoChart rows={tileData[t.id].rows} columns={tileData[t.id].columns} kind={tableKind(specs.get(t.id)?.mark)} width={at.width} frame={at.frame} /></DrawnRows>
              ) : c.list ? (
                <ListChart keep={t.id} list={c.list} frame={at.frame} hue={specs.get(t.id)?.look?.hue} version={version} onPick={(name) => parts.pick(name ? 'marks' : null, name ?? undefined)} />
              ) : (
                <ZoomChart parts={parts} quiet={reading} tile={t.id} of={specs.get(t.id)!} words={specs.get(t.id)?.mark === 'histogram' ? histogramWords(saidOfX(c.spec.xLabel) ?? nameOfX(specs.get(t.id)!), tileFacts[t.id], filterActive) : undefined} ctx={editContext} spec={isFull ? { ...c.spec, width: at.width, height: at.frame.height } : c.spec} version={version} wait={measuring && !tileFacts[t.id]} width={at.width} frame={at.frame} />
              )}
              <LineLegend parts={parts} spec={drawnSpec(specs.get(t.id)!)} overall={overalls[t.id]} per={tileShape(t)?.overall?.per} unit={tileShape(t)?.overall?.percent ? { after: '%' } : tileShape(t)?.overall?.written} />
              <FilteredBadge by={narrowedBy(t, undefined, narrowed)} />
              <ChartThreads tile={t.id} />
              {(used === 0 || tileRows[t.id] === 0) && <p className="mt-2 text-[12px] text-ink-2">No rows match the filters.</p>}
              {takeaways.note(t.id) && <p data-caveat className="mt-2 text-[12px] leading-[1.4] text-muted">{takeaways.note(t.id)}</p>}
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
        {full && <div className="full-veil" aria-hidden onClick={() => useFullView.getState().close()} />}
        {/* An empty space shows itself while a chart is being moved, and takes a new one otherwise. */}
        {!reading && arranging.holes.map((h) => (
          <div key={`${h.x}-${h.y}`} data-hole style={placeOf(h)} className={cx('group/hole flex items-center justify-center rounded-xl border border-dashed text-xs transition-colors', arranging.moving ? 'border-edge bg-faint' : 'border-transparent hover:border-line')}>
            {!arranging.busy && <Button size="sm" variant="ghost" className="opacity-0 focus-visible:opacity-100 group-hover/hole:opacity-100" title="Add a chart in this space, or drag one here" onClick={() => void addChart(h)}>+ Add a chart here</Button>}
          </div>
        ))}
      </div>
  );
  if (reading) {
    return (
      <div className={cx('reading flex min-h-full flex-col gap-7', presenting && 'presenting')}>
        <ReadingTitle takeaway={takeaways.of('dashboard')} />
        {!presenting && <FilterStrip />}
        <div className={cx(lit && 'dimmed')}>{numbers()}</div>
        <div ref={ref} className="min-w-0 space-y-4">
          {zooms.length > 0 && <div className="flex flex-wrap gap-2">{zooms.map((z) => <ZoomChip key={z.tile} zoom={z} title={titleFor(z.tile)} />)}</div>}
          {grid}
        </div>
        {!presenting && <AddressNote />}
        {!presenting && <WhatsRunning tiles={visible} titleOf={titleFor} rows={used} />}
        <ReadingFoot assumed={unsettled.map((f) => ({ label: f.label, value: optionLabel(f) }))} failed={failed} selection={picked} />
      </div>
    );
  }

  // A chart's options need the room the filters take, unless the window has room for both: then they fold to their tab.
  const crowd = crowded(!!inspected, window.innerWidth);
  const rail = railShown(railState, crowd);
  const toggleFilters = () => {
    const next = toggleRail(railState, crowd);
    if (next.save) localStorage.setItem(FILTERS_KEY, next.save);
    setRailState({ open: next.open, peek: next.peek });
    // The keyboard goes from one toggle to the other: hide and show are the same place.
    if (document.activeElement?.matches('[data-rail-toggle]')) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-rail-toggle]')?.focus());
  };
  const seeChecks = useWorkspace((s) => seesBuild(roleIn(s))) ? () => void run('layout.openPanel', { panel: 'summary' }) : undefined;
  const failures = failed > 0 ? `${failed} of ${checks.length} checks failed` : '';
  const trust = <TrustStatus
    assumed={unsettled.length} onDefinitions={onDefinitions} questions={questions} asking={asking} onQuestions={() => setAsking(!asking)} onChecks={seeChecks}
    failed={failures} checks={checks.length === 0 || unchecked > 0 ? 'Checks running…' : failures || (warned ? `${checks.length} checks, ${warned} worth a look` : `${checks.length} checks passed`)}
  />;
  const menuOf = <DashboardMenu onAdd={setWriting} onChart={() => void addChart()} onControls={tiles.some((t) => t.source.kind === 'controls') ? undefined : () => void run('block.controls', shownIds[0] ? { above: shownIds[0] } : {})} onLine={setLine} live={live} fixes={fixable} onPredict={firstGoal ? () => void run('model.propose', { target: firstGoal }) : undefined} />;
  return (
    // Close to Brief's rhythm between the parts of the page; the charts keep the grid's own gap.
    <div className="space-y-6">
      {/* On the workspace's own line. At full screen that line is away, so the trust is on the page. */}
      {focus ? <div className="flex min-h-7 items-center pr-40">{trust}</div> : <>{status && createPortal(trust, status)}{more && createPortal(menuOf, more)}</>}
      <DashboardTitle takeaway={takeaways.of('dashboard')} writing={line} done={() => setLine(null)} />
      {/* Nothing in it, no room for it. */}
      <div className="space-y-2 empty:hidden">
        {asking && <Questions />}
      </div>

      {numbers(!rail && <FilterTab onOpen={toggleFilters} />, picked && <button aria-label="Clear the selection" title={`Selected on a chart, not saved: ${picked.where}`} className="shrink-0 cursor-pointer text-[12px] text-ink-2 underline decoration-edge underline-offset-2 hover:text-ink" onClick={() => dashboardFilter.reset()}>Clear selection</button>)}

      {writing && <NewBlock key={writing} kind={writing} above={shownIds[0]} close={() => setWriting(null)} />}

      {/* Close under the line that says which rows these are, and holds the filters while they are folded. */}
      <div className={cx('-mt-3 grid items-start gap-4', rail && 'lg:grid-cols-[232px_minmax(0,1fr)]')}>
        {rail && <div className="relative z-20"><FilterRail onClose={toggleFilters} /></div>}
        {/* Places, widths and heights all come from `arrange`. */}
        <div ref={ref} className="min-w-0">{grid}</div>
      </div>

      {inspected && shownIds.includes(inspected) && !isBlock(tileById.get(inspected)!) && (
        <ChartInspector
          dock={dock} tile={tileById.get(inspected)!} title={titleFor(inspected)}
          drawn={{ ...chartById.get(inspected), longestLabel: drawFacts[inspected]?.longestLabel, categories: drawFacts[inspected]?.categories }}
          fields={usesOf(inspected)}
          before={shownIds[shownIds.indexOf(inspected) - 1]} after={shownIds[shownIds.indexOf(inspected) + 1]}
        />
      )}
      {sourced && !full && shownIds.includes(sourced) && !isBlock(tileById.get(sourced)!) && (
        <ChartSourcePanel dock={dock} tile={tileById.get(sourced)!} title={titleFor(sourced)} fields={usesOf(sourced)} onEdit={() => inspect(sourced)} />
      )}
      {asSpec && tileById.has(asSpec) && <SpecDialog tile={tileById.get(asSpec)!} title={titleFor(asSpec)} close={() => setAsSpec(null)} />}

      <AddressNote />
      {!focus && <WhatsRunning tiles={visible} titleOf={titleFor} rows={used} />}

      {hidden.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted">Hidden:</span>
          {hidden.map((t) => (
            <Button key={t.id} size="sm" variant="ghost" title="Show this tile again" onClick={() => void run('tile.hide', { tile: t.id, hidden: 'no' })}>
              {isBlock(t) ? shortWords(blockWords(t.source)) : settings(t).title || titles.get(t.id) || 'Tile'} ↺
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Says when the address leaves a filter out, so nobody sends a link that shows more than they see. */
function AddressNote() {
  const n = useFilterLink((s) => s.leftOut);
  if (!n) return null;
  return <p data-address-note className="text-[12px] text-muted">{n === 1 ? 'One filter is' : `${n} filters are`} not in the page address, so a link to this view shows more rows. Columns that may say who someone is, IDs and very long lists stay out.</p>;
}

/** How many questions are worth asking now. Which ones matter is known only once each has been tried on the data. */
function useQuestions(): number {
  const brief = useApp((s) => s.history.present.brief);
  const mode = useApp((s) => s.mode);
  const skipped = useApp((s) => s.skipped);
  const weighing = useApp((s) => s.weighing);
  const n = useMemo(() => pickQuestions(brief, mode, new Set(skipped)).length, [brief, mode, skipped]);
  return weighing ? 0 : n;
}

const cardOf = (id: string) => document.querySelector(`[data-tile="${CSS.escape(id)}"]`);

/** A chart's title. Selecting it selects the chart: the prompt bar is then aimed at it. */
function SelectTitle({ parts, children }: { parts: PartHands; children: ReactNode }) {
  const on = parts.on === 'title';
  return <button aria-pressed={on} className={cx('cursor-pointer text-left', on && 'text-select')} title={on ? 'Click again (or Esc) to let go' : 'Select this chart'} onClick={() => parts.pick(on ? null : 'title')}>{children}</button>;
}

/** A table or a number. Clicking a row selects it, by its first cell; it narrows nothing. */
function DrawnRows({ tile, height, children }: { tile: string; height: number; children: ReactNode }) {
  const pick = (target: EventTarget) => {
    const row = (target as Element).closest('tbody tr'), name = row?.querySelector('td')?.textContent?.trim() || 'Values', was = useApp.getState().selectedPart;
    if (was?.tile === tile && was.part === 'marks' && was.name === name) unpick(tile);
    else selectTile(tile, { part: 'marks', name, still: true });
  };
  return (
    <div
      data-plot tabIndex={0} role="group" aria-label="Values: Enter selects them" className="cursor-pointer overflow-auto" style={{ height }}
      onClick={(e) => pick(e.target)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); pick(e.target); } }}
    >{children}</div>
  );
}

/** What to take from a chart, beside a rule so it reads as the point being made. Two lines, always as high, so plots in a row stay level. */
function ReadingTakeaway({ takeaway, room }: { takeaway?: ShownTakeaway; room: boolean }) {
  if (!takeaway) return room ? <div aria-hidden className="mt-2 h-11" /> : null;
  return (
    <p data-takeaway className="mt-2 flex h-11 items-start border-l-2 border-ink pl-3 text-[14px] leading-[22px] text-ink" title={takeaway.text}>
      <span className="line-clamp-2">{takeaway.text}{takeaway.suggested && <SuggestedMark computed={takeaway.computed} />}</span>
    </p>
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

function DataTile({ tile, card, data, narrowed, cell, filterActive, reading, menu, takeaway, className, parts }: { parts: PartHands; reading: boolean; tile: Tile; card: CardTile; data?: TileData; narrowed: string[]; cell: Cell; filterActive: boolean; menu: ReactNode; takeaway: ReactNode; className?: string }) {
  const sqlTile = tile.source.kind === 'sql';
  const dashboardFiltered = useApp((s) => !!s.views?.shown);
  const unfiltered = dashboardFiltered && (sqlTile || !data?.where);
  return (
    <Card
      className={className} tile={card}
      tone={sqlTile ? 'dashed' : undefined}
      title={<SelectTitle parts={parts}>{tile.patch.title ?? (sqlTile ? 'SQL tile' : 'Answer')}</SelectTitle>}
      right={!reading && <>{sqlTile ? <CheckBadge status="nobrief" /> : <Tag tone="accent">From Q&A</Tag>}</>} takeaway={takeaway} actions={menu}
    >
      {!data ? <p className="text-xs text-muted">Running…</p> : data.error ? <p className="text-xs text-bad">{data.error}</p> : <DrawnRows tile={tile.id} height={cell.frame.height}><AutoChart rows={data.rows} columns={data.columns} kind={tableKind(tile.patch.mark)} width={cell.width} frame={cell.frame} /></DrawnRows>}
      <FilteredBadge by={narrowedBy(tile, data?.where, narrowed)} />
      {!sqlTile && 'sql' in tile.source && <Maturing sql={tile.source.sql} rows={data?.rows} columns={data?.columns} />}
      {<p aria-hidden={!filterActive} className={cx('mt-2 text-[11px] text-warn', !filterActive && 'invisible')}>A selection on a chart does not apply to this tile.</p>}
      {unfiltered && <p className="mt-2 text-[11px] text-warn">{sqlTile ? 'Dashboard filters do not apply to your SQL tile.' : 'Not filtered: this answer reads the raw table.'}</p>}
      {sqlTile && <p className="mt-2 text-[11px] text-muted">Your SQL decides what this shows. The Checks do not cover it.</p>}
      {!reading && <p data-stays className={cx('text-[11px] text-muted', !sqlTile && 'mt-2')}>{staysHere(tile)}</p>}
    </Card>
  );
}

const EACH = { year: 'years', quarter: 'quarters', month: 'months', week: 'weeks', day: 'days' } as const;

/**
 * A chart that can be zoomed in on: a year into its months, a bar of a histogram into narrower ones. Under it,
 * where you are and the way back, or how to zoom in, or a button for what is selected on it.
 */
function ZoomChart({ tile, of, ctx, words, quiet, ...chart }: { parts: PartHands; /** Says where you are, but not how to zoom. */ quiet?: boolean; tile: string; of: ChartSpec; words?: string; ctx: EditContext; spec: Record<string, unknown>; version: number; wait: boolean; width: number; frame: Frame }) {
  const [picked, setPicked] = useState<Part | null>(null);
  const drop = useRef<(() => void) | undefined>(undefined);
  const [error, setError] = useState('');
  const where = zoomable(of, ctx);
  const steps = of.drill ?? [];
  const go = async (args: Part | { keep: number }) => {
    // Kept now: by the time this is done, the chart has been drawn again.
    const unselect = drop.current;
    const r = await run('chart.zoom', { tile, ...('keep' in args ? args : { min: String(args.min), max: String(args.max) }) });
    setError(r.ok ? '' : r.error);
    if (!r.ok) return;
    // What was selected is what every chart shows now, so the selection has nothing left to do.
    unselect?.();
    setPicked(null);
  };
  const same = (a: Part | null, b: Part | null) => a?.min === b?.min && a?.max === b?.max;
  const next = picked && where ? zoomStep(of, picked, ctx) : null;
  const unit = where?.unit;
  // Days are as far as dates go, and quarters when that is all the file has.
  const deeper = !!where && (unit === null || !!where.into);
  const hands = where ? {
    where,
    onPick: (p: Part | null, unselect?: () => void) => { drop.current = unselect; setPicked((was) => (same(was, p) ? was : p)); },
    zoom: (p: Part) => { if (zoomStep(of, p, ctx)) void go(p); },
  } : undefined;
  const hint = `${words ? `${words} ` : ''}${deeper ? `Double-click a ${unit ?? 'bar'} to see ${unit === null ? 'inside it' : `its ${EACH[where!.into!]}`}.` : ''}`;
  const onPlot = (drawnSpec(of).notes ?? []).filter((n): n is Words => n.kind === 'text');
  /** Move words to another place, or without one take them away. */
  const rewrite = async (w: Words, at?: Pick<Words, 'x' | 'y'>) => {
    const r = await run('chart.annotate', { tile, clear: true, notes: (of.notes ?? []).flatMap((n) => (n !== w ? [noteArgs(n)] : at ? [noteArgs({ ...w, ...at })] : [])) });
    setError(r.ok ? '' : r.error);
  };
  const crumb = 'cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink';
  return (
    <>
      <div className="relative">
        <MosaicChart {...chart} keep={tile} hands={hands} />
        <ChartWords
          words={onPlot} box={{ left: Number(chart.spec.marginLeft ?? 52), right: 20, top: chart.frame.marginTop, height: chart.frame.height - chart.frame.marginTop - chart.frame.marginBottom }}
          onPick={() => chart.parts.pick('note')} onRemove={(w) => void rewrite(w)} onMove={quiet ? undefined : (w, at) => void rewrite(w, at)}
        />
      </div>
      {(steps.length > 0 || error || (!quiet && (next || deeper || words))) && (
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
            : (words || deeper) && !quiet && <Hint title={hint}>{steps.length > 0 && '· '}{words ?? hint}</Hint>}
          {error && <span role="alert" className="text-bad">{error}</span>}
        </div>
      )}
    </>
  );
}

/**
 * One line of words, a whole sentence at a time: one that doesn't fit wraps out of sight instead of stopping halfway.
 * A first sentence too long for the line ends in "…". The title has them all.
 */
function Hint({ title, children }: { title: string; children: React.ReactNode }) {
  const text = [children].flat().filter((c) => typeof c === 'string').join('');
  return <span className="hint flex h-4 min-w-0 flex-wrap gap-x-1 overflow-hidden leading-4" title={title}>{text.split(/(?<=\.) /).map((s, i) => <span key={i} className="max-w-full truncate">{`${s} `}</span>)}</span>;
}

/** What a histogram's axis says it is of, without the unit. */
const saidOfX = (label: unknown) => (typeof label === 'string' ? label.replace(/ \([^)]*\)$/, '') : undefined);

/** The column a histogram is of. */
const nameOfX = (spec: ChartSpec) => columnOf(spec.x, currentBrief()) ?? 'the values';

/** How to read a histogram, in words: people know bars per category better than bars per range. */
function histogramWords(name: string, facts: TileFacts | undefined, filterActive: boolean): string {
  const f = facts?.kind === 'distribution' && !filterActive ? facts : undefined;
  return `Taller bar, more rows with ${name} in that range.${f?.median != null ? ` Half are at ${readable(f.median)} or less.` : ''}`;
}

/** Labels for a chart's lines, under it: "- - Target · 13.7". The average line carries its own label, on the chart. A line's number is the one it was given, never typed text. */
function LineLegend({ spec, overall, per, unit, parts }: { parts: PartHands; /** What goes around its values. */ unit?: { before?: string; after?: string }; spec?: ChartSpec; overall?: number; per?: string }) {
  if (!spec) return null;
  const lines = (spec.notes ?? []).filter((n): n is Extract<Note, { kind: 'line' }> => n.kind === 'line');
  const v = valueChannel(spec);
  const relative = !!(v && spec[v]?.relative);
  const num = (x: number) => `${unit?.before ?? ''}${readable(x)}${unit?.after ?? ''}`;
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
        <button key={it.key} aria-pressed={parts.on === 'line'} title="Select this line" onClick={() => parts.pick(parts.on === 'line' ? null : 'line')} className={cx('flex cursor-pointer items-center gap-1.5 text-left hover:text-ink', parts.on === 'line' && 'text-select')}>
          <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" stroke={it.stroke} strokeDasharray={it.dash} /></svg>
          {it.text}
        </button>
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
    <Card className={className} tile={card} tone="dashed" title={failure.title} actions={menu}>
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
      {filterSays(filter, currentBrief(), fieldTypes())}
      <button
        aria-label="Remove this filter" title="Remove this filter"
        className="cursor-pointer text-muted hover:text-ink"
        onClick={() => void run('filter.clear', { on, column: 'role' in filter ? filter.role : filter.field })}
      >✕</button>
    </span>
  );
}

/**
 * Every saved filter in force: the dashboard's and each chart's own. Each can be removed alone; Clear all removes
 * every one. `inline` is Explore's: in the line under the numbers, which is always there and stays one line high,
 * scrolling sideways. A bar of its own would push the filters and charts out from under the pointer.
 */
export function FilterBar({ tiles, asked, inline }: { inline?: boolean; tiles: { id: string; title: string; filters: Filter[] }[]; /** Over a question: what was selected on the dashboard narrows the answer too. */ asked?: boolean }) {
  const picked = useApp((s) => (asked ? s.selection : null));
  const dashboard = useApp((s) => s.history.present.layout.filters) ?? NO_FILTERS;
  if (!dashboard.length && !tiles.length && !picked) return null;
  const clearAll = () => {
    if (dashboard.length || tiles.length) void run('filter.clear', { on: 'all' });
    dashboardFilter.reset();
  };
  return (
    <div role="group" aria-label="Filters in force" className={inline ? 'flex min-w-0 items-center gap-3 text-[12px] [&_*]:flex-nowrap [&_span]:shrink-0' : 'flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-line bg-faint px-3 py-2 text-xs'}>
      <div className={inline ? 'flex min-w-0 items-center gap-3 overflow-x-auto whitespace-nowrap [scrollbar-width:none]' : 'contents'}>
      {!inline && <span className="font-medium text-ink">Filtered</span>}
      {dashboard.length > 0 && (
        <span className="flex flex-wrap items-center gap-1">
          {!inline && <span className="text-muted">Whole dashboard:</span>}
          {dashboard.map((f, i) => <FilterChip key={i} on="dashboard" filter={f} />)}
        </span>
      )}
      {tiles.map((t) => (
        <span key={t.id} className="flex flex-wrap items-center gap-1">
          <span className="text-muted">{t.title}:</span>
          {t.filters.map((f, i) => <FilterChip key={i} on={t.id} filter={f} />)}
        </span>
      ))}
      {picked && (
        <span className="flex flex-wrap items-center gap-1">
          <span className="text-muted">Selected:</span>
          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-ink" title="Selected on the dashboard. Answers read only these rows.">{picked.words}<button aria-label="Clear the selection" title="Clear the selection" className="cursor-pointer text-muted hover:text-ink" onClick={() => dashboardFilter.reset()}>✕</button></span>
        </span>
      )}
      </div>
      <button className={cx('shrink-0 cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink', !inline && 'ml-auto')} onClick={clearAll}>Clear all</button>
    </div>
  );
}

/** Says that the dashboard shows only the part one chart is zoomed in on, and goes back out. In the row that is always there, so nothing moves between two double-clicks. */
const ZoomChip = ({ zoom, title }: { zoom: Zoom; title: string }) => (
  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-ink" title={`Zoomed in on "${title}". Every chart shows only this part.`}>
    Zoomed to {zoom.name}
    <button aria-label="Zoom out" title="Zoom out" className="cursor-pointer text-muted hover:text-ink" onClick={() => void run('chart.zoom', { tile: zoom.tile, keep: 0 })}>✕</button>
  </span>
);

