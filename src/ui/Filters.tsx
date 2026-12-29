// Explore's suggested filters: slices that set several filters in one click (core/filterPresets.ts), then the columns
// to filter by one at a time (core/suggestedFilters.ts), each with the control its data asks for
// (core/filterControls.ts). Explore has them in a column beside the charts, with counts and shapes; Brief in one line
// over them. Both change the same Filters.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { brief as currentBrief, fieldTypes, historyNow, inOneStep, tileSpec, undo, useApp, usePack, useTiles } from '../app/store';
import { containsSql, quantileContSql, textSql } from '../core/dialect';
import { filterColumn, filterCondition, filterEnd, filterValues, type Filter, type RangeWords } from '../core/filter';
import { FILTER_CONTROLS, MAX_CHIPS, MAX_CONTROLS, RANGE_BARS, rangeAt, rangeEnds, rangeScale, spanOf, spansOf, toggleValues, type ControlKind, type FilterControl, type RangeScale } from '../core/filterControls';
import { columnLabel, presetClick, presetOn, type FilterPreset } from '../core/filterPresets';
import { heldFilters, RECENT, shownFilters, type SuggestionContext } from '../core/suggestedFilters';
import { readable } from '../core/number';
import { quoteIdent } from '../core/pack';
import { query } from '../engine/duckdb';
import { filterControls } from '../llm/skills';
import { offeredFilters, run } from '../tools';
import { and, column as sqlColumn, gte, literal, lte } from '@uwdata/mosaic-sql';
import { dashboardFilter } from './Charts';
import { dragging } from './Kpis';
import { filterTurns, type FilterChange } from './filterTurns';
import { PresetReview, ReviewButton } from './PresetReview';
import { IconButton } from './Blocks';
import { dateColumn } from '../core/freshness';
import type { BlockSource } from '../core/layout';
import type { CardTile } from './primitives';
import { rowsOf, usePresets, type Presets as PresetList } from './usePresets';
import { liveRange, type LiveRange } from './liveRange';
import { Icon } from './icons';
import { cx, useDismiss } from './primitives';
import { int, pct } from './format';

const NO_FILTERS: Filter[] = [];
/** A column's name as people would say it: the Brief's word for it, or the column's own. */
const nameOf = (column: string) => columnLabel(currentBrief(), column);
const columnIn = (f: Filter) => { try { return filterColumn(f, currentBrief()); } catch { return null; } };
const useFilters = () => useApp((s) => s.history.present.layout.filters) ?? NO_FILTERS;
const turns = filterTurns((column, to) => (to ? run('filter.set', { on: 'dashboard', column, ...to } as never) : run('filter.clear', { on: 'dashboard', column })));
const set = (column: string, to: NonNullable<FilterChange>) => void turns.change(column, to);
const clear = (column: string) => void turns.change(column, null);

/** What a model chose for this data, asked once however often a page opens. */
const chosen = new Map<string, Promise<FilterControl[]>>();

/** What was asked lately, in the chat and by the answers on the dashboard: the latest first. */
function useAsked(): { text: string; uses?: string[] }[] {
  const chat = useApp((s) => s.chat);
  const answers = useApp((s) => s.answers);
  return useMemo(() => {
    const out: { text: string; uses?: string[] }[] = [];
    for (let i = chat.length - 1; i >= 0 && out.length < RECENT; i--) {
      const c = chat[i];
      const answer = c.kind === 'answer' ? answers[c.answerId] : undefined, text = c.kind === 'user' ? c.text : answer?.question;
      if (!text) continue;
      // A question and its answer are two items: one question.
      const before = out.at(-1);
      if (before && c.kind === 'user' && before.text === text) continue;
      out.push({ text, uses: answer?.plan?.uses });
    }
    return out;
  }, [chat, answers]);
}

interface Controls {
  offered: { column: string; controls: ControlKind[] }[];
  list: FilterControl[];
  /** What the dashboard shows and what was asked. */
  context: SuggestionContext;
  /** Whether the list is held as it is now. */
  held: boolean;
  /** For the element the filters are in: while the pointer or the keyboard is there, the list stays as it is. */
  hold: { onPointerEnter: () => void; onPointerLeave: (e: React.PointerEvent) => void; onFocus: () => void; onBlur: (e: React.FocusEvent) => void };
}

/** The filters to show: the ones someone chose, else the ones that fit the data, the charts and the questions now. */
function useControls(): Controls {
  const layout = useApp((s) => s.history.present.layout);
  const brief = useApp((s) => s.history.present.brief);
  const profile = useApp((s) => s.profile);
  const status = useApp((s) => s.llmStatus);
  const llm = useApp((s) => s.llm);
  const pack = usePack();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const offered = useMemo(offeredFilters, [profile, brief]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fields = useMemo(() => fieldTypes(), [profile, brief]);
  const [model, setModel] = useState<{ key: string; list: FilterControl[] } | null>(null);
  const kept = layout.rail;
  const key = `${profile?.fingerprint} ${llm.model} ${offered.map((o) => o.column).join()}`;
  useEffect(() => {
    if (kept || !profile || status !== 'ok' || !offered.length) return;
    let alive = true;
    const asked = chosen.get(key) ?? filterControls(llm, pack, currentBrief(), profile, offered);
    chosen.set(key, asked);
    asked.then((list) => { if (alive) setModel({ key, list }); }, () => { chosen.delete(key); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, status, !kept]);
  const tiles = useTiles(), asked = useAsked(), filters = useFilters();
  const context = useMemo((): SuggestionContext => {
    const shown = tiles.filter((t) => !t.patch.look?.hidden);
    return {
      brief, fields, filters, columns: profile?.columns ?? [], rows: profile?.rows ?? 0,
      derived: pack.derivedColumns, measures: pack.measures(brief), kpis: pack.kpis(brief),
      charts: shown.filter((t) => t.source.kind === 'brief' || t.source.kind === 'chart').map(tileSpec),
      queries: shown.flatMap((t) => (t.source.kind === 'sql' || t.source.kind === 'answer' ? [t.source.sql] : [])),
      // Pinned answers were asked too, before what is in the chat now.
      asked: [...asked, ...shown.flatMap((t) => {
        const was = t.source.kind === 'answer' ? { text: t.source.question, uses: t.source.uses } : t.source.kind === 'chart' && t.source.asked ? { text: t.source.asked.question } : null;
        return was && !asked.some((a) => a.text === was.text) ? [was] : [];
      })],
      definitions: pack.slices?.(brief), groupings: pack.groupings, notAmounts: pack.notAmounts,
      model: model?.key === key ? model.list : undefined,
    };
  }, [brief, fields, filters, profile, pack, tiles, asked, model, key]);
  const now = useMemo(() => shownFilters({ rail: kept, controls: layout.controls }, context), [kept, layout.controls, context]);

  // In use, the list keeps still: a chart that changes, or an answer that comes, never moves a control from under the hand.
  const [held, setHeld] = useState<{ data: string | undefined; list: FilterControl[] } | null>(null);
  const over = useRef(false);
  const data = profile?.fingerprint;
  const list = useMemo(() => (held && held.data === data && !kept ? heldFilters(held.list, now, context) : now), [held, data, kept, now, context]);
  const grab = () => setHeld((h) => (h?.data === data ? h : { data, list }));
  const hold: Controls['hold'] = {
    onPointerEnter: () => { over.current = true; grab(); },
    onPointerLeave: (e) => { over.current = false; if (!e.currentTarget.contains(document.activeElement)) setHeld(null); },
    onFocus: grab,
    onBlur: (e) => { if (!over.current && !e.currentTarget.contains(e.relatedTarget)) setHeld(null); },
  };
  return { offered, list, hold, context, held: !!held && held.data === data };
}

// ---------- Presets: several filters in one click ----------

/** Put a preset on, or take it off: all its filters together, as one step to undo. */
function clickPreset(p: FilterPreset, all: readonly FilterPreset[]) {
  // What it does is worked out when its turn comes: a second click finds what the first one did.
  return turns.together(async () => {
    const start = historyNow().present;
    const { clear: off, set: on } = presetClick(p, all, start.layout.filters ?? [], currentBrief());
    const went = await inOneStep(async () => {
      for (const column of off) if (!(await run('filter.clear', { on: 'dashboard', column })).ok) return false;
      for (const f of on) if (!(await run('filter.set', { on: 'dashboard', ...f } as never)).ok) return false;
      return true;
    });
    // Half a preset is another question.
    if (!went && historyNow().present !== start) await undo();
  });
}

function Presets({ of }: { of: PresetList }) {
  const filters = useFilters(), brief = useApp((s) => s.history.present.brief);
  return (
    <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-1">
      {of.shown.map((p) => {
        const on = presetOn(p, filters, brief), n = rowsOf(p.id);
        return (
          <li key={p.id} className="min-w-0">
            <button
              data-preset aria-pressed={on} title={`${p.detail}${n === undefined ? '' : `\n${int(n)} rows`}\n${on ? 'Click to take these filters off' : 'Click to set these filters'}`} onClick={() => void clickPreset(p, of.all)}
              className={cx('block h-full w-full cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition-colors duration-[120ms]', on ? 'border-ink bg-ink text-on-ink' : 'border-line bg-panel hover:border-edge hover:bg-wash')}
            >
              <span className="block text-[13px] font-medium leading-[18px]">{p.name}</span>
              <span className={cx('mt-0.5 line-clamp-3 text-[11px] leading-[14px]', on ? 'opacity-75' : 'text-muted')}>{p.preview}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Every column that can be filtered by, to list or not, and what each listed one is filtered with. */
function Choices({ offered, list }: Pick<Controls, 'offered' | 'list'>) {
  const save = (next: FilterControl[]) => void run('layout.filterRail', { columns: next.map((c) => c.column), controls: next });
  return (
    <div className="space-y-0.5">
      {offered.map((o) => {
        const on = list.find((c) => c.column === o.column);
        return (
          <div key={o.column} className="flex items-center gap-2 rounded-md px-1.5 hover:bg-wash">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-[13px]">
              <input type="checkbox" aria-label={`Filter by ${nameOf(o.column)}`} className="accent-ink" checked={!!on} disabled={!on && list.length >= MAX_CONTROLS} onChange={() => save(on ? list.filter((c) => c !== on) : [...list, { column: o.column, as: o.controls[0] }])} />
              <span className="truncate" title={o.column}>{nameOf(o.column)}</span>
            </label>
            {on && o.controls.length > 1 && (
              <select aria-label={`How to filter by ${nameOf(o.column)}`} value={on.as} onChange={(e) => save(list.map((c) => (c === on ? { ...c, as: e.target.value as ControlKind } : c)))} className="h-6 cursor-pointer rounded border border-line bg-panel px-1 text-[12px]">
                {o.controls.map((k) => <option key={k} value={k}>{FILTER_CONTROLS.find((c) => c.id === k)!.label}</option>)}
              </select>
            )}
          </div>
        );
      })}
    </div>
  );
}

const link = 'cursor-pointer text-[12px] text-ink-2 hover:text-ink hover:underline hover:underline-offset-2';

function Choose({ of }: { of: Controls }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div ref={box} className="relative">
      <button aria-expanded={open} className={link} title="Choose which columns to filter by, and how" onClick={() => setOpen(!open)}>Choose</button>
      {open && <div className="menu absolute left-0 top-7 z-30 max-h-80 w-72 overflow-y-auto p-2 max-sm:left-auto max-sm:right-0"><Choices offered={of.offered} list={of.list} /></div>}
    </div>
  );
}

const clearAll = (filters: Filter[]) => { void turns.clear(() => filters.length && run('filter.clear', { on: 'dashboard' })); dashboardFilter.reset(); };

/**
 * The filters in force, whoever set them, at the top. Their first line is there even with none, and a preset takes one
 * line however many filters it sets, so the first click doesn't push what was clicked down.
 */
function InForce({ filters, selecting, preset, all }: { filters: Filter[]; selecting: boolean; preset?: FilterPreset; all: readonly FilterPreset[] }) {
  const any = filters.length > 0;
  const rest = filters.filter((f) => !preset?.filters.some((p) => p.column === columnIn(f)));
  const row = 'flex h-7 min-w-0 flex-1 items-center rounded-md bg-wash px-2 *:min-w-0 *:flex-1';
  const lines = [
    ...(preset ? [<div key="preset" className={row}><span className="flex items-center gap-2 text-[12px]"><span className="min-w-0 flex-1 truncate" title={preset.detail}>{preset.name}</span><button aria-label={`Remove these filters: ${preset.name}`} className="cursor-pointer text-muted hover:text-ink" onClick={() => void clickPreset(preset, all)}>✕</button></span></div>] : []),
    ...rest.map((f, i) => <div key={i} className={row}><Kept filter={f} /></div>),
  ];
  return (
    <section aria-label={any ? `Filters in use (${filters.length})` : 'Filters in use'} className="mt-2 space-y-1 border-b border-line pb-3">
      <div className="flex h-7 items-center gap-3">
        {lines[0] ?? <p className="mr-auto text-[12px] text-muted">{selecting ? 'A selection on a chart' : 'None in use'}</p>}
        {(any || selecting) && <button className={link} onClick={() => clearAll(filters)}>Clear</button>}
      </div>
      {lines.slice(1).map((l) => <div key={l.key} className="flex">{l}</div>)}
    </section>
  );
}

/** Explore's filters: the ones in use, the suggested presets, then a column at a time with counts, shapes and exact ends. */
export function FilterRail({ onClose }: { onClose: () => void }) {
  const filters = useFilters();
  const selecting = useApp((s) => s.filterActive);
  const of = useControls();
  const presets = usePresets(of, filters);
  const [reviewing, setReviewing] = useState(false);
  if (!of.offered.length) return null;
  const on = presets?.shown.find((p) => presetOn(p, filters, of.context.brief));
  return (
    <aside id="filter-rail" aria-label="Suggested filters" className="card p-4" {...of.hold}>
      <div className="flex h-6 items-center gap-3">
        <h2 className="mr-auto whitespace-nowrap text-[13px] font-semibold">Suggested filters</h2>
        <button data-rail-toggle aria-expanded="true" aria-controls="filter-rail" className="cursor-pointer text-muted hover:text-ink" aria-label="Hide the suggested filters" title="Hide the suggested filters. The ones in use stay." onClick={onClose}>⟨</button>
      </div>
      <InForce filters={filters} selecting={selecting} preset={on} all={presets?.all ?? []} />
      {!presets && <div aria-hidden className="mt-3 space-y-1.5">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="shimmer h-12 rounded-lg" />)}</div>}
      {presets && (
        <div className="mt-3">
          {reviewing ? <PresetReview of={presets} context={of.context} filters={filters} onDone={() => setReviewing(false)} /> : (
            <>
              <Presets of={presets} />
              <div className={presets.shown.length ? 'mt-1.5' : ''}><ReviewButton of={presets} onOpen={() => setReviewing(true)} /></div>
            </>
          )}
        </div>
      )}
      <div className="mt-5 flex items-center border-t border-line pt-3">
        <h3 className="mr-auto text-[12px] font-medium text-ink-2">Filter by column</h3>
        {of.list.length > 0 && <Choose of={of} />}
      </div>
      {of.list.length === 0 && <div className="mt-2"><Choices offered={of.offered} list={of.list} /></div>}
      {of.list.map((c, i) => (
        <section key={c.column} data-control={c.as} className={i ? 'mt-5' : 'mt-3'} aria-label={nameOf(c.column)}>
          <h4 className="mb-1.5 text-[12px] text-muted">{nameOf(c.column)}</h4>
          <Control {...c} />
        </section>
      ))}
    </aside>
  );
}

/**
 * Explore's filters folded: a button on the line between the numbers and the charts, just over where they were open, so
 * it takes no room of its own. It says how many are on, and whether a selection narrows the dashboard.
 */
export function FilterTab({ onOpen }: { onOpen: () => void }) {
  const on = useFilters().length;
  const selecting = useApp((s) => s.filterActive);
  const words = useApp((s) => s.selection?.words);
  const what = [on ? `${on} on` : '', selecting ? 'a selection' : ''].filter(Boolean).join(', ');
  return (
    <button
      data-rail-toggle aria-expanded="false" aria-controls="filter-rail" aria-label={`Show the suggested filters${what ? ` (${what})` : ''}`}
      title={words ? `Show the suggested filters. Selected: ${words}` : 'Show the suggested filters'} onClick={onOpen}
      className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-panel px-2.5 text-[12px] font-medium text-ink-2 hover:bg-wash hover:text-ink"
    >
      <Icon name="filter" size={13} />Suggested filters
      {on > 0 && <span className="rounded-full bg-ink px-1.5 text-[11px] leading-[18px] text-on-ink">{on}</span>}
      {selecting && <span className="h-1.5 w-1.5 rounded-full bg-select" title="A selection narrows the dashboard" />}
    </button>
  );
}

/** Brief's filters: one line. What fits in it is in it; the rest opens under its name. */
export function FilterStrip() {
  const filters = useFilters();
  const selecting = useApp((s) => s.filterActive);
  const of = useControls();
  if (!of.offered.length) return null;
  const others = filters.filter((f) => !of.list.some((c) => c.column === columnIn(f)));
  return (
    <div role="group" aria-label="Suggested filters" className="flex flex-wrap items-center gap-x-5 gap-y-2" {...of.hold}>
      {of.list.map((c) => {
        const own = filters.find((f) => columnIn(f) === c.column);
        if (c.as === 'chips') return <FewChips key={c.column} control={c} own={own} />;
        return c.as === 'toggle' || c.as === 'search' ? <InLine key={c.column} control={c} /> : <Folded key={c.column} control={c} own={own} />;
      })}
      {others.map((f, i) => <span key={i} className="max-w-64"><Kept filter={f} /></span>)}
      <span className="flex items-center gap-3">
        {(filters.length > 0 || selecting) && <button className={link} onClick={() => clearAll(filters)}>Clear</button>}
        <Choose of={of} />
      </span>
    </div>
  );
}

/**
 * The control bar block: date range buttons, segment pills and Reset in one row. It sets the dashboard's filters, the
 * same ones as beside the charts, so the two always agree. A column the block doesn't name is the first of its kind
 * among the filters offered there.
 */
export function ControlBar({ tile, source, card, className }: { tile: string; source: Extract<BlockSource, { kind: 'controls' }>; card: CardTile; className?: string }) {
  const filters = useFilters();
  const selecting = useApp((s) => s.filterActive);
  const brief = useApp((s) => s.history.present.brief), profile = useApp((s) => s.profile);
  const of = useControls();
  const offers = (kind: ControlKind) => of.list.find((c) => c.as === kind)?.column ?? of.offered.find((o) => o.controls[0] === kind)?.column;
  const date = source.date ?? offers('dates') ?? dateColumn(brief, profile) ?? undefined;
  const segment = source.segment ?? offers('chips') ?? offers('toggle');
  const has = (column?: string): column is string => !!column && !!profile?.columns.some((c) => c.name === column);
  return (
    <section data-tile={tile} data-block="controls" aria-label="Control bar" style={card.place} className={cx('group/card relative min-w-0', className)} {...of.hold}>
      <div data-body className="flex flex-wrap items-center gap-x-5 gap-y-2 pr-16">
        {has(date) && <DateButtons column={date} />}
        {has(segment) && <div data-control="chips" role="group" aria-label={nameOf(segment)} className="flex min-w-0 items-center gap-2"><span className="text-[12px] text-muted">{nameOf(segment)}</span><Control column={segment} as="chips" compact /></div>}
        {!has(date) && !has(segment) && <p className="text-[12px] text-muted">This data has no dates or groups to filter by.</p>}
        <button data-reset disabled={!filters.length && !selecting} className="h-6.5 cursor-pointer rounded-md border border-line px-2.5 text-[12px] text-ink-2 hover:bg-wash hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent" title="Show all rows again" onClick={() => clearAll(filters)}>Reset</button>
      </div>
      {card.grab && (
        <div className="quiet">
          <span data-grip onPointerDown={card.grab} title="Drag to move" className="flex h-6 w-5 cursor-grab touch-none items-center justify-center text-muted hover:text-ink"><Icon name="grip" size={14} /></span>
          <IconButton icon="bin" label="Remove the control bar" onClick={() => void run('layout.removeTile', { tile })} />
        </div>
      )}
      {card.edges}
    </section>
  );
}

/** A date column's spans as buttons, ending where the data ends. */
function DateButtons({ column }: { column: string }) {
  const own = useFilters().find((f) => columnIn(f) === column);
  const spans = useSpans(column);
  const now = spanOf(own, spans);
  return (
    <div data-control="dates" role="group" aria-label={nameOf(column)} className="flex flex-wrap items-center gap-1.5">
      <span className="mr-0.5 text-[12px] text-muted">{nameOf(column)}</span>
      <Pill on={!own} label={`${nameOf(column)}: all`} onClick={() => own && clear(column)}>All</Pill>
      {spans.map((s) => <Pill key={s.id} on={now === s} label={`${nameOf(column)}: ${s.label}`} title={`${s.min} to ${s.max ?? 'the end of the data'}`} onClick={() => set(column, { min: s.min, ...(s.max ? { max: s.max } : {}) })}>{s.label}</Pill>)}
    </div>
  );
}

const InLine = ({ control: c }: { control: FilterControl }) => (
  <div data-control={c.as} role="group" aria-label={nameOf(c.column)} className="flex items-center gap-2"><span className="text-[12px] text-muted">{nameOf(c.column)}</span><Control {...c} compact /></div>
);

/** Most letters of pills one line has room for. */
const ROOM = 24;
/** Short values, such as A to E, stand in the line. Longer ones would push the rest off it, so they fold. */
function FewChips({ control: c, own }: { control: FilterControl; own?: Filter }) {
  const pack = usePack();
  const col = quoteIdent(c.column);
  const rows = useRows(`SELECT DISTINCT CAST(${col} AS VARCHAR) AS v FROM "${pack.viewName}" WHERE ${col} IS NOT NULL LIMIT ${MAX_CHIPS * 2}`, `Filter: ${c.column}`);
  const short = !!rows && rows.reduce((n, r) => n + String(r.v).length, 0) <= ROOM;
  return short ? <InLine control={c} /> : <Folded control={c} own={own} />;
}

/** What a filter keeps, in a few words, for the button it is folded under. */
function says(f: Filter | undefined): string {
  if (!f) return 'All';
  if (f.label) return f.label;
  const values = filterValues(f).map(String);
  if (values.length) return `${f.drop?.length ? 'not ' : ''}${values.length > 2 ? `${values[0]} +${values.length - 1}` : values.join(', ')}`;
  if (f.contains) return `“${f.contains}”`;
  if (f.missing) return f.missing === 'only' ? '(blank)' : 'not missing';
  let as: RangeWords = 'grouped';
  try { if (fieldTypes()[filterColumn(f, currentBrief())]?.grain === 'year') as = 'year'; } catch { /* It no longer fits the data: written as any number. */ }
  return f.min !== undefined && f.max !== undefined ? `${filterEnd(f.min, as)} – ${filterEnd(f.max, as)}` : f.min !== undefined ? `from ${filterEnd(f.min, as)}` : `up to ${filterEnd(f.max, as)}`;
}

function Folded({ control: c, own }: { control: FilterControl; own?: Filter }) {
  const [open, setOpen] = useState(false);
  const [right, setRight] = useState(false);
  const box = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const spans = useSpans(c.column);
  const span = c.as === 'dates' ? spanOf(own, spans) : undefined;
  return (
    <div ref={box} data-control={c.as} className="relative">
      <button
        aria-expanded={open} onClick={(e) => { setRight(e.currentTarget.getBoundingClientRect().left + 300 > window.innerWidth); setOpen(!open); }}
        className={cx('flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[12px] transition-colors duration-[120ms] hover:border-edge', own ? 'border-ink bg-panel' : 'border-line bg-panel')}
      >
        <span className="text-muted">{nameOf(c.column)}</span><span className={cx('max-w-40 truncate', own && 'font-medium')}>{span?.label ?? says(own)}</span><span aria-hidden className="text-muted">▾</span>
      </button>
      {open && <div className={cx('menu absolute top-9 z-30 w-72 p-3', right ? 'right-0' : 'left-0')}><Control {...c} /></div>}
    </div>
  );
}

/** A filter in force, in words, with a way to take it off. */
function Kept({ filter }: { filter: Filter }) {
  const column = columnIn(filter), name = column ? nameOf(column) : 'Filter';
  const span = spanOf(filter, useSpans(column ?? ''));
  const words = span?.label ?? says(filter);
  return (
    <span className="flex items-center gap-2 text-[12px]">
      <span className="min-w-0 flex-1 truncate" title={`${column ?? ''}: ${words}`}><span className="text-muted">{name}</span> {words}</span>
      <button aria-label={`Remove this filter: ${name}`} className="cursor-pointer text-muted hover:text-ink" onClick={() => clear('role' in filter ? filter.role : filter.field)}>✕</button>
    </span>
  );
}

function Control({ column, as, compact = false }: FilterControl & { compact?: boolean }) {
  const own = useFilters().find((f) => columnIn(f) === column);
  const props = { column, own, compact };
  switch (as) {
    case 'toggle': return <Toggle {...props} />;
    case 'chips': return <Chips {...props} />;
    case 'picker': return <Picker {...props} />;
    case 'range': return <Range {...props} />;
    case 'dates': return <Dates {...props} />;
    case 'search': return <TextSearch {...props} />;
  }
}
interface Of { column: string; own?: Filter; compact: boolean }

// ---------- What the data has ----------

/** The other filters as SQL, so that a count says what a click would keep. */
function useOthers(column: string): string {
  const filters = useFilters();
  const version = useApp((s) => s.viewVersion);
  return useMemo(() => {
    const ctx = { brief: currentBrief(), fields: fieldTypes() };
    return filters.filter((f) => columnIn(f) !== column).flatMap((f) => { try { return [`(${filterCondition(f, ctx)})`]; } catch { return []; } }).join(' AND ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, column, version]);
}

/** Rows of a query, asked again when it or the data changes. The last ones stay until new ones come, so nothing flickers. */
function useRows(sql: string | null, label: string): Record<string, unknown>[] | null {
  const version = useApp((s) => s.viewVersion);
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  useEffect(() => {
    if (!sql) return;
    let alive = true;
    query(sql, label).then((r) => { if (alive) setRows(r); }, () => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [sql, label, version]);
  return rows;
}

interface Value { v: string; n: number }
function useValues(column: string, find: string, limit: number): Value[] | null {
  const pack = usePack(), others = useOthers(column);
  const c = quoteIdent(column), text = `CAST(${c} AS VARCHAR)`;
  const where = [`${c} IS NOT NULL`, others, find && containsSql(`lower(${text})`, `lower(${textSql(find)})`)].filter(Boolean).join(' AND ');
  const rows = useRows(`SELECT ${text} AS v, count(*) AS n FROM "${pack.viewName}" WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limit}`, `Filter: ${column}`);
  return useMemo(() => rows?.map((x) => ({ v: String(x.v), n: Number(x.n) })) ?? null, [rows]);
}

/** How many rows have no value, under the other filters. Looked-up columns are empty where nothing matched. */
function useMissing(column: string): number {
  const pack = usePack(), others = useOthers(column);
  const c = quoteIdent(column), where = [`${c} IS NULL`, others].filter(Boolean).join(' AND ');
  const rows = useRows(`SELECT count(*) AS n FROM "${pack.viewName}" WHERE ${where}`, `Filter: ${column} missing`);
  return Number(rows?.[0]?.n ?? 0);
}

/** Rows with no value, as "(blank)". One click keeps only them. */
function Blank({ column, own, compact }: Of) {
  const n = useMissing(column), on = own?.missing === 'only';
  if (!n && !on) return null;
  return (
    <Pill on={on} label={`${nameOf(column)}: (blank)`} title={`${int(n)} rows`} onClick={() => (on ? clear(column) : set(column, { missing: 'only' }))}>
      <span>(blank)</span>{!compact && <span className={cx('text-[11px] tabular-nums', on ? 'opacity-75' : 'text-muted')}>{int(n)}</span>}
    </Pill>
  );
}

/** Keep one more value, or one fewer. A filter that leaves values out starts again from the one clicked. */
function toggle(column: string, own: Filter | undefined, v: string) {
  void turns.toggle(column, (own?.keep ?? []).map(String), v);
}
const states = (own?: Filter) => ({ on: new Set((own?.keep ?? []).map(String)), off: new Set((own?.drop ?? []).map(String)) });

// ---------- The controls ----------

const Pill = ({ on, off, label, title, onClick, children }: { on: boolean; off?: boolean; label: string; title?: string; onClick: () => void; children: ReactNode }) => (
  <button aria-label={label} aria-pressed={on} title={title} onClick={onClick} className={cx('flex h-6.5 min-w-7 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[12px] transition-colors duration-[120ms]', on ? 'border-ink bg-ink text-on-ink' : 'border-line bg-panel text-ink-2 hover:border-edge hover:text-ink', off && 'line-through opacity-60')}>{children}</button>
);

function Toggle({ column, own, compact }: Of) {
  // Every value it has, not only those the other filters leave: a switch with one side isn't one.
  const pack = usePack();
  const c = quoteIdent(column);
  const all = useRows(`SELECT DISTINCT CAST(${c} AS VARCHAR) AS v FROM "${pack.viewName}" WHERE ${c} IS NOT NULL ORDER BY 1 LIMIT 3`, `Filter: ${column}`);
  const counts = useValues(column, '', 3);
  const { on, off } = states(own);
  const sides = toggleValues((all ?? []).map((x) => String(x.v)));
  const now = on.size === 1 ? [...on][0] : off.size === 1 ? sides.find((x) => !off.has(x.value))?.value : undefined;
  const side = 'flex h-6 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px]';
  const look = (picked: boolean) => cx(side, !compact && 'flex-1', picked ? 'bg-panel font-medium text-ink shadow-sm' : 'text-ink-2 hover:text-ink');
  return (
    <div className={cx('flex flex-wrap items-center gap-1.5', compact && 'inline-flex')}>
      <div role="radiogroup" aria-label={nameOf(column)} className={cx('rounded-full bg-wash p-0.5', compact ? 'inline-flex' : 'flex')}>
        <button role="radio" aria-checked={now === undefined && own?.missing !== 'only'} className={look(now === undefined && own?.missing !== 'only')} onClick={() => own && clear(column)}>All</button>
        {sides.map((x) => {
          const n = counts?.find((v) => v.v === x.value)?.n;
          return <button key={x.value} role="radio" aria-checked={now === x.value} title={n === undefined ? undefined : `${int(n)} rows`} className={look(now === x.value)} onClick={() => set(column, { keep: [x.value] })}><span className="truncate">{x.label}</span></button>;
        })}
      </div>
      <Blank column={column} own={own} compact={compact} />
    </div>
  );
}

function Chips({ column, own, compact }: Of) {
  const rows = useValues(column, '', MAX_CHIPS * 2);
  const { on, off } = states(own);
  const all = [...(rows ?? []), ...[...on].filter((v) => !rows?.some((r) => r.v === v)).map((v) => ({ v, n: 0 }))].sort((a, b) => a.v.localeCompare(b.v, 'en', { numeric: true }));
  const total = rows?.reduce((sum, r) => sum + r.n, 0) || 1;
  return (
    <div className="flex flex-wrap gap-1.5">
      {all.map((r) => (
        <Pill key={r.v} label={`${nameOf(column)}: ${r.v}`} on={on.has(r.v)} off={off.has(r.v)} title={`${int(r.n)} rows, ${pct((100 * r.n) / total, 1)}`} onClick={() => toggle(column, own, r.v)}>
          <span className="max-w-40 truncate">{r.v || 'Blank'}</span>{!compact && <span className={cx('text-[11px] tabular-nums', on.has(r.v) ? 'opacity-75' : 'text-muted')}>{int(r.n)}</span>}
        </Pill>
      ))}
      <Blank column={column} own={own} compact={compact} />
    </div>
  );
}

const SHOWN = 6, FOUND = 60;
const box = 'h-8 w-full rounded-lg border border-line bg-transparent px-2.5 text-[13px] outline-none placeholder:text-muted focus:border-select';
const letGo = (e: React.KeyboardEvent<HTMLInputElement>, empty: () => void) => { if (e.key === 'Escape' && e.currentTarget.value) { e.preventDefault(); e.stopPropagation(); empty(); } };

function Picker({ column, own }: Of) {
  const [find, setFind] = useState('');
  const [all, setAll] = useState(false);
  const rows = useValues(column, find.trim(), FOUND);
  const { on, off } = states(own);
  const most = Math.max(1, ...(rows ?? []).map((r) => r.n));
  // What is kept stays in sight, whatever else is listed.
  const kept = [...on].filter((v) => !rows?.some((r) => r.v === v)).map((v) => ({ v, n: null }));
  const shown = [...(find ? [] : kept), ...(rows ?? []).filter((r, i) => all || find || i < SHOWN || on.has(r.v))];
  return (
    <>
      <input type="search" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => letGo(e, () => setFind(''))} aria-label={`Search ${nameOf(column)}`} placeholder="Search" className={box} />
      <div className="mt-1.5"><Blank column={column} own={own} compact={false} /></div>
      <ul className="mt-1.5 max-h-72 space-y-0.5 overflow-y-auto">
        {shown.map((r) => (
          <li key={r.v}>
            <button aria-label={`${nameOf(column)}: ${r.v}`} aria-pressed={on.has(r.v)} onClick={() => toggle(column, own, r.v)} className={cx('block w-full cursor-pointer rounded-md px-1.5 pb-1.5 pt-1 text-left transition-colors duration-[120ms] hover:bg-wash', on.has(r.v) && 'bg-wash', ((on.size > 0 && !on.has(r.v)) || off.has(r.v)) && 'text-muted', off.has(r.v) && 'line-through')}>
              <span className="flex items-baseline justify-between gap-2 text-[13px]"><span className={cx('truncate', on.has(r.v) && 'font-medium')}>{on.has(r.v) && '✓ '}{r.v || 'Blank'}</span>{r.n !== null && <span className="text-[12px] tabular-nums text-muted">{int(r.n)}</span>}</span>
              {r.n !== null && <span aria-hidden className={cx('mt-1 block h-0.5 rounded-full', on.has(r.v) ? 'bg-select' : on.size ? 'bg-line' : 'bg-edge')} style={{ width: `${Math.max(2, (100 * r.n) / most)}%` }} />}
            </button>
          </li>
        ))}
        {rows && !shown.length && <li className="px-1.5 py-1 text-[12px] text-muted">{find ? `Nothing matches “${find}”` : 'No rows'}</li>}
      </ul>
      {!find && (rows?.length ?? 0) > SHOWN && <button className="mt-1 cursor-pointer text-[12px] text-muted hover:text-ink" onClick={() => setAll(!all)}>{all ? 'Fewer' : `${rows!.length === FOUND ? 'More' : `${rows!.length - SHOWN} more`}`}</button>}
    </>
  );
}

/** How long to wait for the next key or nudge before the charts follow. */
const PAUSE = 300;

/** A value being changed by hand: what is on screen moves at once, and the filter follows when the hand rests. */
function useDraft<T>(now: T, save: (v: T) => void) {
  const [draft, setDraft] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(save);
  latest.current = save;
  const key = JSON.stringify(now);
  // The filter has caught up, or was changed from somewhere else.
  useEffect(() => setDraft(null), [key]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (v: T) => { setDraft(v); clearTimeout(timer.current); timer.current = setTimeout(() => latest.current(v), PAUSE); };
  /** Move what is on screen only: something else sets the filter, such as a drag when it is let go. */
  const hold = (v: T) => { clearTimeout(timer.current); setDraft(v); };
  return [draft ?? now, change, hold] as const;
}

/** What a dragged range narrows for now, as a passing selection on the dashboard: the ends the filter would get. */
function previewRange(column: string, ends: { min?: string; max?: string } | null) {
  const field = sqlColumn(column);
  const parts = ends ? [ends.min !== undefined && gte(field, literal(Number(ends.min))), ends.max !== undefined && lte(field, literal(Number(ends.max)))].filter((p) => p !== false) : [];
  dashboardFilter.update({ source: dragging, fields: [field], value: ends, predicate: parts.length ? and(...parts) : null } as never);
}

function Range({ column, own }: Of) {
  const pack = usePack(), others = useOthers(column);
  const type = useApp((s) => s.profile?.columns.find((c) => c.name === column)?.type ?? '');
  const c = quoteIdent(column);
  const q = useRows(`SELECT min(${c}) AS a, max(${c}) AS b, ${quantileContSql(c, 0.005)} AS lo, ${quantileContSql(c, 0.995)} AS hi FROM "${pack.viewName}" WHERE ${c} IS NOT NULL`, `Filter: ${column}`)?.[0];
  const r = useMemo(() => (q ? rangeScale({ min: Number(q.a), max: Number(q.b), low: Number(q.lo), high: Number(q.hi) }, /INT/i.test(type)) : null), [q, type]);
  if (!q) return <div aria-hidden className="shimmer h-16 rounded-lg" />;
  if (!r) return <><p className="text-[12px] text-muted">Every row has the same value.</p><div className="mt-1.5"><Blank column={column} own={own} compact={false} /></div></>;
  return <><RangeOver column={column} own={own} r={r} others={others} past={{ low: Number(q.a) < r.lo, high: Number(q.b) > r.hi }} /><div className="mt-1.5"><Blank column={column} own={own} compact={false} /></div></>;
}

function RangeOver({ column, own, r, others, past }: { column: string; own?: Filter; r: RangeScale; others: string; /** Whether the data goes on past the ends. */ past: { low: boolean; high: boolean } }) {
  const pack = usePack();
  const name = nameOf(column);
  const width = (r.hi - r.lo) / RANGE_BARS;
  const bars = useRows(`SELECT least(${RANGE_BARS - 1}, greatest(0, floor((CAST(${quoteIdent(column)} AS DOUBLE) - ${r.lo}) / ${width}))) AS b, count(*) AS n FROM "${pack.viewName}" WHERE ${quoteIdent(column)} IS NOT NULL${others && ` AND ${others}`} GROUP BY 1`, `Filter: ${column}`);
  const heights = useMemo(() => { const h = Array<number>(RANGE_BARS).fill(0); for (const x of bars ?? []) h[Number(x.b)] = Number(x.n); return h; }, [bars]);
  const most = Math.max(1, ...heights);
  const save = (v: [number, number]) => { const ends = rangeEnds(v, r); return ends ? run('filter.set', { on: 'dashboard', column, ...ends } as never) : own ? run('filter.clear', { on: 'dashboard', column }) : undefined; };
  const [[a, b], change, hold] = useDraft(rangeAt(own, r), (v) => void save(v));
  // A drag narrows the dashboard as it goes, and sets the filter once when let go: one step to undo. Keys still wait for a pause.
  const drag = useRef<LiveRange<[number, number]> | null>(null);
  const grab = () => {
    if (drag.current) return;
    const live = liveRange<[number, number]>({ preview: (v) => previewRange(column, v && rangeEnds(v, r)), commit: save });
    drag.current = live;
    const letGo = () => { window.removeEventListener('pointerup', letGo); window.removeEventListener('pointercancel', letGo); drag.current = null; void live.release(); };
    window.addEventListener('pointerup', letGo);
    window.addEventListener('pointercancel', letGo);
  };
  const move = (v: [number, number]) => { if (drag.current) { hold(v); drag.current.move(v); } else change(v); };
  const at = (v: number) => (100 * (v - r.lo)) / (r.hi - r.lo);
  const words = (v: number, end: 'low' | 'high') => `${readable(v)}${v === r[end === 'low' ? 'lo' : 'hi'] && past[end] ? (end === 'low' ? ' or less' : ' or more') : ''}`;
  const typed = (v: string, end: 0 | 1) => {
    const x = Number(v);
    if (v.trim() === '' || !Number.isFinite(x)) return;
    const next: [number, number] = end ? [Math.min(a, x), x] : [x, Math.max(b, x)];
    // Typed ends are exact, even past the ends of the slider.
    set(column, { ...(next[0] > r.lo || (end === 0 && x < r.lo) ? { min: String(next[0]) } : {}), ...(next[1] < r.hi || (end === 1 && x > r.hi) ? { max: String(next[1]) } : {}) } as never);
  };
  return (
    <div>
      <div aria-hidden className="mx-[7px] flex h-9 items-end gap-px">
        {heights.map((n, i) => { const mid = r.lo + (i + 0.5) * width; return <span key={i} className={cx('flex-1 rounded-t-[1px]', mid >= a && mid <= b ? 'bg-chart-primary' : 'bg-chart-muted')} style={{ height: `${n ? Math.max(4, (100 * n) / most) : 0}%` }} />; })}
      </div>
      <div className="range2">
        <span aria-hidden className="range2-on" style={{ left: `${at(a)}%`, right: `${100 - at(b)}%` }} />
        <input type="range" aria-label={`${name}, from`} aria-valuetext={words(a, 'low')} min={r.lo} max={r.hi} step={r.step} value={a} style={{ zIndex: a > (r.lo + r.hi) / 2 ? 2 : 1 }} onPointerDown={grab} onChange={(e) => move([Math.min(Number(e.target.value), b), b])} />
        <input type="range" aria-label={`${name}, to`} aria-valuetext={words(b, 'high')} min={r.lo} max={r.hi} step={r.step} value={b} style={{ zIndex: 1 }} onPointerDown={grab} onChange={(e) => move([a, Math.max(Number(e.target.value), a)])} />
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-[12px] text-muted">
        {([0, 1] as const).map((end) => {
          const v = end ? b : a, open = end ? b >= r.hi : a <= r.lo;
          const exact = end ? own?.max : own?.min;
          return (
            <span key={end} className="contents">
              {end === 1 && <span aria-hidden>–</span>}
              <input
                key={`${open} ${exact ?? v}`} inputMode="decimal" aria-label={`${name}, ${end ? 'highest' : 'lowest'}`} defaultValue={exact !== undefined && Number(exact) !== v ? String(exact) : open ? '' : String(v)} placeholder={end ? 'Highest' : 'Lowest'}
                onBlur={(e) => { if (e.target.value !== e.target.defaultValue) typed(e.target.value, end); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                className="h-7 w-0 min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 text-[12px] tabular-nums text-ink outline-none placeholder:text-muted focus:border-select"
              />
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** The spans of time this column's dates cover. */
function useSpans(column: string) {
  const c = useApp((s) => s.profile?.columns.find((x) => x.name === column));
  return useMemo(() => spansOf(c, fieldTypes()[column]?.grain), [c, column]);
}

function Dates({ column, own }: Of) {
  const c = useApp((s) => s.profile?.columns.find((x) => x.name === column));
  const spans = useSpans(column);
  const now = spanOf(own, spans);
  const first = String(c?.min ?? '').slice(0, 10), last = String(c?.max ?? '').slice(0, 10);
  const ends = (min: string, max: string) => {
    const to = { ...(min && min > first ? { min } : {}), ...(max && max < last ? { max } : {}) };
    if (Object.keys(to).length) set(column, to); else if (own) clear(column);
  };
  const [[from, to], change] = useDraft<[string, string]>([String(own?.min ?? first).slice(0, 10), String(own?.max ?? last).slice(0, 10)], ([a, b]) => { if (a && b && a <= b) ends(a, b); });
  const field = 'h-7 w-0 min-w-0 flex-1 rounded-md border border-line bg-transparent px-1.5 text-[12px] tabular-nums outline-none focus:border-select [&::-webkit-calendar-picker-indicator]:hidden';
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        <Pill on={!own} label={`${nameOf(column)}: all`} onClick={() => own && clear(column)}>All</Pill>
        {spans.map((s) => <Pill key={s.id} on={now === s} label={`${nameOf(column)}: ${s.label}`} title={`${s.min} to ${s.max ?? last}`} onClick={() => set(column, { min: s.min, ...(s.max ? { max: s.max } : {}) })}>{s.label}</Pill>)}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
        <input type="date" aria-label={`${nameOf(column)}, from`} min={first} max={last} value={from} onChange={(e) => change([e.target.value, to])} className={field} />
        <span aria-hidden>–</span>
        <input type="date" aria-label={`${nameOf(column)}, to`} min={first} max={last} value={to} onChange={(e) => change([from, e.target.value])} className={field} />
      </div>
      <div className="mt-1.5"><Blank column={column} own={own} compact={false} /></div>
    </div>
  );
}

function TextSearch({ column, own, compact }: Of) {
  const [text, change] = useDraft(own?.contains ?? '', (v) => { if (v.trim()) set(column, { contains: v.trim() }); else if (own) clear(column); });
  return (
    <div>
      <input type="search" value={text} onChange={(e) => change(e.target.value)} onKeyDown={(e) => letGo(e, () => change(''))} aria-label={`${nameOf(column)} contains`} placeholder="Contains…" className={compact ? 'h-7 w-40 rounded-full border border-line bg-panel px-3 text-[12px] outline-none placeholder:text-muted focus:border-select' : box} />
      <div className={compact ? 'mt-1' : 'mt-1.5'}><Blank column={column} own={own} compact={compact} /></div>
    </div>
  );
}
