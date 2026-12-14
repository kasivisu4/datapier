// The chart editor: everything that can be changed about one chart, beside a large live picture of it. Every control
// is a Tool call, the same one a prompt makes, so the dashboard follows at once and each change can be undone.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { brief as currentBrief, fieldTypes, historyNow, inOneStep, pack, rankQuery, resetHistory, tileShape, tileSpec, undo, useApp, viewFor, type TileData } from '../app/store';
import { prompt } from '../app/prompt';
import { filterColumn, filterValues } from '../core/filter';
import { quoteIdent } from '../core/pack';
import { isChanged, type Tile } from '../core/layout';
import type { ShapeType } from '../core/chartShape';
import { HUES, HUE_NAMES, isValue, refName, settingsOf, type Aggregate, type Channel, type ChannelName, type ChartPatch, type Mark, type Note, type TimeUnit, type ChartSpec } from '../core/chartSpec';
import { aggregatesFor, columnOf, columnsFor, grains, MAX_COLORS, slotsOf, withBins, withColumn, withGrain, withLabel, withMark, withValue, notesThatFit, type EditContext } from '../core/chartEdit';
import type { FieldInfo } from '../core/semantic';
import { filtersOn, run } from '../tools';
import type { ToolResult } from '../core/tool';
import { DRAW_OPTIONS } from '../spec/compile';
import { buildSpec, rotates, type DrawFacts } from '../spec/buildSpec';
import { CARD_INSET, PLOT, PLOT_FRAME } from '../spec/arrange';
import { query } from '../engine/duckdb';
import { AutoChart, MosaicChart, tableKind } from './Charts';
import { ChatItemView } from './Chat';
import { SpecPanel } from './SpecPanel';
import { useWidth } from './width';
import { Button, cx } from './primitives';

const HOW: Record<Aggregate, string> = { mean: 'Average', sum: 'Total', median: 'Median', min: 'Lowest', max: 'Highest', count: 'Filled-in rows', distinct: 'Different values' };
const KINDS: [FieldInfo['type'][], string][] = [[['category', 'flag'], 'Categories'], [['time'], 'Dates'], [['number'], 'Numbers'], [['id'], 'Nearly all different']];
const FIELD = 'h-8 min-w-0 rounded-lg border border-line bg-white px-2 text-xs text-ink outline-none focus:border-accent';

/** What the editor needs to know about how the chart is drawn now. */
export interface Drawn { type?: ShapeType; shown?: number; sideways?: boolean; longestLabel?: number; categories?: number; across?: number }

/** The ways to draw a chart, with a small picture of each. Area is a line with the space under it shaded. */
type Kind = Mark | 'area';
const KIND_NAMES: [Kind, string, string][] = [
  ['bar', 'Bars', 'M3 13V8M8 13V3M13 13V6'], ['line', 'Line', 'M2 11l4-5 3 3 5-6'], ['area', 'Area', 'M2 11l4-5 3 3 5-6v10H2z'], ['point', 'Dots', 'M4 11h.01M7 6h.01M12 9h.01M13 4h.01'],
  ['histogram', 'Histogram', 'M2 13v-3h4v3M6 13V4h4v9M10 13V8h4v5M1 13h14'], ['table', 'Table', 'M2 3h12v10H2zM2 7h12M7 3v10'], ['number', 'Number', 'M6 3L4 13M12 3l-2 10M3 6h11M2 10h11'],
];
const TABS = [['prompt', 'Prompt'], ['data', 'Data'], ['style', 'Style'], ['spec', 'Spec']] as const;
type Tab = (typeof TABS)[number][0];

const Icon = ({ d }: { d: string }) => <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;

export function EditButton({ onClick }: { onClick: () => void }) {
  return <button onClick={onClick} aria-label="Tile options" title="Change this chart" className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-[#eef2f6] hover:text-ink"><Icon d="M10.5 3l2.5 2.5L6 12.5l-3 .5.5-3zM9 4.5L11.5 7" /></button>;
}

interface Inputs { drawFacts: Record<string, DrawFacts>; fields: Record<string, FieldInfo> }

export function ChartEditor({ tile, title, data, drawn, inputs, before, after, start, close }: { tile: Tile; title: string; data?: TileData; drawn?: Drawn; inputs: Inputs; before?: string; after?: string; start: Tab; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current?.showModal();
    box.current?.focus();
  }, []);
  const [tab, setTab] = useState<Tab>(start);
  /** The dashboard as it was when this opened: Discard goes back to it. */
  const [opened] = useState(historyNow);
  const history = useApp((s) => s.history);
  const changed = history.past.length > opened.past.length;

  const id = tile.id;
  const spec = tileSpec(tile);
  const isChart = tile.source.kind === 'brief' || tile.source.kind === 'chart';
  const ctx: EditContext = { brief: currentBrief(), measures: pack().measures(currentBrief()), fields: fieldTypes(), derived: pack().derivedColumns };
  const [problem, setProblem] = useState('');
  const tell = async (result: Promise<ToolResult>) => { const r = await result; setProblem(r.ok ? '' : r.error); };
  const change = (patch: ChartPatch) => void tell(run('chart.update', { tile: id, spec: patch }));
  const [dragged, setDragged] = useState<string | null>(null);

  // On a log scale there is no zero to shade down to, so an area is drawn as a line, and is called one.
  const kind: Kind = spec.mark === 'line' && spec.look?.area && spec.look.scale !== 'log' ? 'area' : spec.mark;
  // Going through the kinds to compare them starts from the same chart each time: what a number or a histogram can't
  // show is back as soon as a kind that can show it is chosen.
  const [from, setFrom] = useState({ spec, title: tile.patch.title });
  const picked = useRef<string | null>(null);
  /** The notes the last kind left on the chart: others than these were added since, by hand. */
  const left = useRef<string | undefined>(undefined);
  const shows = JSON.stringify([spec.mark, spec.x, spec.y, spec.color]);
  useEffect(() => {
    if (picked.current === '' || (picked.current === shows && spec.mark !== from.spec.mark)) return;
    picked.current = null;
    setFrom({ spec, title: tile.patch.title });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(spec), tile.patch.title]);
  const toKind = (k: Kind): ChartPatch | null => {
    const mark = k === 'area' ? 'line' : k, back = mark === from.spec.mark;
    const p = back ? {} : withMark(from.spec, mark, ctx);
    if (!p) return null;
    const to = { ...from.spec, ...p };
    return {
      mark, x: to.x ?? null, y: to.y ?? null, ...(to.color || spec.color ? { color: to.color ?? null } : {}), ...(back ? { title: from.title ?? null } : {}),
      ...(k === 'area' ? { look: { area: true, scale: 'linear' as const } } : { look: { ...(k === 'line' ? { area: false } : {}), scale: from.spec.look?.scale ?? 'linear' } }),
    };
  };
  const tileSpecNow = () => {
    const now = useApp.getState().history.present.layout.tiles.find((t) => t.id === id);
    return now && tileSpec(now);
  };
  const pickKind = async (k: Kind) => {
    const p = toKind(k);
    if (!p || k === kind) return;
    const wanted = picked.current && JSON.stringify(spec.notes) !== left.current ? spec.notes : from.spec.notes;
    picked.current = '';
    await inOneStep(async () => {
      await tell(run('chart.update', { tile: id, spec: p }));
      // Notes the last kind couldn't draw come back with one that can.
      const next = tileSpecNow(), fit = next && notesThatFit({ ...next, notes: wanted });
      if (fit?.length && JSON.stringify(fit) !== JSON.stringify(next!.notes)) await run('chart.annotate', { tile: id, clear: true, notes: fit.map((n) => (n.kind !== 'line' ? n : n.value === 'overall' ? { kind: n.kind, label: n.label, overall: true } : { ...n, value: n.value })) });
    });
    const made = tileSpecNow();
    left.current = JSON.stringify(made?.notes);
    picked.current = made ? JSON.stringify([made.mark, made.x, made.y, made.color]) : null;
  };
  const why = (k: Kind) => (toKind(k) ? '' : k === 'line' || k === 'area' ? 'This data has no date' : k === 'histogram' ? 'This data has no number column' : 'This data has no column to group by');
  // Only ideas this chart can follow.
  const options = drawn?.type ? DRAW_OPTIONS[drawn.type] : [];
  const bars = drawn?.type === 'bar-by-category' || drawn?.type === 'ranked-bars' || drawn?.type === 'dot-plot';
  const ideas = [
    ...((drawn?.categories ?? 0) > 10 && options.includes('topN') ? ['top 10'] : []), ...(options.includes('scale') ? [spec.look?.scale === 'log' ? 'linear scale' : 'log scale'] : []),
    ...(bars ? ['highlight the highest'] : []), ...(options.includes('relative') && !spec.x?.relative && !spec.y?.relative ? ['compared to the average'] : []), ...(spec.mark === 'bar' ? ['as dots'] : []),
  ];
  const tabs = TABS.filter(([t]) => t === 'prompt' || (isChart && (t !== 'spec' || drawn?.type)));
  const shown = tabs.some(([t]) => t === tab) ? tab : 'prompt';

  return (
    <dialog
      ref={box} role="dialog" aria-label="Change this chart" data-for={id} tabIndex={-1}
      onCancel={(e) => { e.preventDefault(); close(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}
      onMouseDown={(e) => {
        // Only a press outside the box: its own edge is part of it.
        const r = e.currentTarget.getBoundingClientRect();
        if (e.target === e.currentTarget && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) close();
      }}
      className="editor m-auto h-[min(92vh,900px)] max-h-none w-[min(96vw,1360px)] max-w-none overflow-hidden rounded-2xl border border-line bg-panel p-0 text-xs text-ink shadow-2xl outline-none"
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#e6f3ff] text-data"><Icon d={KIND_NAMES.find(([k]) => k === kind)![2]} /></span>
          <div className="min-w-0 flex-1"><TextBox name="Title" value={title} placeholder="Its own title" large save={(t) => void tell(run('tile.title', { tile: id, title: t }))} /></div>
          <Button size="sm" variant="ghost" disabled={!changed} onClick={() => void undo()}>↶ Undo</Button>
          {changed && <Button size="sm" variant="ghost" title="Put the dashboard back as it was when you opened this" onClick={() => { void resetHistory(opened); close(); }}>Discard</Button>}
          <Button variant="primary" onClick={close}>Done</Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          <div className="flex min-h-0 shrink-0 flex-col gap-4 border-line bg-surface p-5 lg:w-[58%] lg:shrink lg:overflow-y-auto lg:border-r">
            <Choice label="Chart" large value={isChart ? kind : tableKind(spec.mark)}
              options={isChart ? KIND_NAMES.map(([k, name, d]) => [k, name, why(k), d]) : KIND_NAMES.filter(([k]) => ['bar', 'line', 'table', 'number'].includes(k)).map(([k, name, d]) => [k, name, '', d])}
              pick={(k) => { if (!isChart) void tell(run('tile.chart', { tile: id, chart: k as 'bar' })); else void pickKind(k as Kind); }} />
            <Preview tile={tile} data={data} inputs={inputs} across={drawn?.across} />
            {problem && <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-bad">{problem}</p>}
            <div className="flex items-center gap-1 border-t border-line pt-3">
              <Button size="sm" variant="ghost" disabled={!before} onClick={() => void run('tile.place', { tile: id, on: before!, side: 'swap' })} aria-label="Move earlier" title="Trade places with the chart before">←</Button>
              <Button size="sm" variant="ghost" disabled={!after} onClick={() => void run('tile.place', { tile: id, on: after!, side: 'swap' })} aria-label="Move later" title="Trade places with the chart after">→</Button>
              <span className="flex-1" />
              {tile.source.kind === 'brief' && isChanged(tile) && <Button size="sm" variant="ghost" title="Put this chart back the way it was first drawn" onClick={() => void tell(run('tile.reset', { tile: id }))}>Reset</Button>}
              <Button size="sm" variant="ghost" onClick={() => { close(); void run('tile.hide', { tile: id, hidden: 'yes' }); }}>Hide tile</Button>
              {tile.source.kind !== 'brief' && <Button size="sm" variant="danger" onClick={() => { close(); void run('layout.removeTile', { tile: id }); }}>Remove</Button>}
            </div>
          </div>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div role="tablist" className="flex shrink-0 gap-1 border-b border-line px-5 pt-2">
              {tabs.map(([t, name]) => (
                <button key={t} role="tab" aria-selected={shown === t} onClick={() => setTab(t)} className={cx('-mb-px cursor-pointer border-b-2 px-3 py-2 text-[13px] font-medium', shown === t ? 'border-ink text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>{name}</button>
              ))}
            </div>
            <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto p-5">
              {shown === 'prompt' && <PromptTab tile={id} ideas={ideas} />}
              {shown === 'data' && <><DataTab {...{ tile, spec, ctx, drawn, change, tell, dragged, setProblem }} /><Columns ctx={ctx} drag={setDragged} /></>}
              {shown === 'style' && <StyleTab {...{ tile, spec, drawn, change, tell }} />}
              {shown === 'spec' && <SpecPanel tile={id} />}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** The chart as it is now, as large as fits. It is for looking: a click or a drag here selects nothing. */
function Preview({ tile, data, inputs, across }: { tile: Tile; data?: TileData; inputs: Inputs; across?: number }) {
  const version = useApp((s) => s.viewVersion);
  const [ref, width] = useWidth<HTMLDivElement>(0);
  const w = Math.floor(width / 10) * 10;
  // The box takes the height that is left, whatever is in it, and the chart fills the box.
  const box = useRef<HTMLElement>(null);
  const [tall, setTall] = useState(300);
  useLayoutEffect(() => {
    const fit = () => setTall(Math.floor(Math.min(620, Math.max(220, box.current!.clientHeight - 32)) / 10) * 10);
    const ro = new ResizeObserver(fit);
    fit();
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const { charts, cells, failed } = useMemo(() => {
    const alone = { ...tile, patch: { ...tile.patch, look: { ...tile.patch.look, hidden: false } } };
    // Names run the way they do on the dashboard, though there is more room for them here.
    const facts = { ...inputs.drawFacts, [tile.id]: { ...inputs.drawFacts[tile.id], across } };
    const at = (plot: number) => buildSpec(pack(), currentBrief(), [alone], w + CARD_INSET, facts, inputs.fields, viewFor, {}, { width: w, plot });
    const guess = tall - (PLOT_FRAME.height - PLOT.normal), first = at(guess);
    // Turned names need more room below, which comes off the plot.
    const over = (first.cells[0]?.frame.height ?? tall) - tall;
    return over > 0 ? at(Math.max(120, guess - over)) : first;
  }, [tile, w, tall, inputs, across]);
  const chart = charts[0], frame = cells[0]?.frame ?? PLOT_FRAME;
  const still = (e: { stopPropagation(): void }) => e.stopPropagation();
  return (
    <section ref={box} aria-label="Preview" className="card min-h-[280px] shrink-0 grow basis-0 overflow-auto p-4">
      <div ref={ref} onPointerDownCapture={still} onMouseDownCapture={still} onClickCapture={still} onDoubleClickCapture={still}>
        {w > 0 && (failed?.length ? <p className="text-ink-2">{failed[0].error}</p>
          : !chart || chart.query ? (
            !data ? <p className="text-muted">Running…</p> : data.error ? <p className="text-bad">{data.error}</p>
              : <AutoChart rows={data.rows} columns={data.columns} kind={tableKind(tileSpec(tile).mark)} width={w} frame={frame} />
          ) : <MosaicChart spec={chart.spec} version={version} width={w} frame={frame} />)}
      </div>
    </section>
  );
}

const TYPE_MARKS: Record<FieldInfo['type'], string> = { category: 'Aa', flag: 'Aa', time: '▦', number: '#', id: 'ID' };

/** The data's columns, to drag onto an axis. The drop-downs on the Data tab do the same without a mouse. */
function Columns({ ctx, drag }: { ctx: EditContext; drag: (column: string | null) => void }) {
  return (
    <div>
      <p className="mb-1.5 mt-5 text-muted">Or drag a column onto a box above</p>
      <div className="flex flex-wrap gap-1.5">
        {Object.values(ctx.fields).map((f) => (
          <span
            key={f.name} draggable title={KINDS.find(([t]) => t.includes(f.type))?.[1]}
            onDragStart={(e) => { e.dataTransfer.setData('text/plain', f.name); e.dataTransfer.effectAllowed = 'copy'; const c = f.name; setTimeout(() => drag(c)); }} onDragEnd={() => drag(null)}
            className="inline-flex cursor-grab items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1 font-mono text-[11px] hover:border-data"
          >
            <i aria-hidden className="text-[10px] not-italic text-muted">{TYPE_MARKS[f.type]}</i>{f.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A place a column can be dropped. */
function Drop({ name, active, drop, children }: { name: string; active: boolean; drop: (column: string) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      data-drop={name}
      onDragOver={(e) => { if (active) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const c = e.dataTransfer.getData('text/plain'); if (c) drop(c); }}
      className={cx('rounded-xl border p-3 transition-colors', over ? 'border-data bg-[#e6f3ff]' : active ? 'border-dashed border-data/60 bg-[#f5faff]' : 'border-line')}
    >
      {children}
    </div>
  );
}

function PromptTab({ tile, ideas }: { tile: string; ideas: string[] }) {
  const chat = useApp((s) => s.chat);
  const hasModel = useApp((s) => s.llmStatus === 'ok');
  const [text, setText] = useState('');
  /** Only what was said since this opened. */
  const [from] = useState(chat.length);
  const said = chat.slice(from);
  const busy = said.some((c) => c.kind === 'run' && c.status === 'running');
  const send = (t: string) => { if (t.trim() && !busy) { setText(''); void prompt(t.trim(), tile); } };
  return (
    <div className="space-y-4">
      <form onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <label className="text-muted" htmlFor="chart-prompt">Say what this chart should show, or how it should look</label>
        <textarea
          id="chart-prompt" aria-label="Change this chart by prompt" rows={3} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }}
          placeholder={hasModel ? 'For example: the average by region, as dots, in green' : `For example: ${ideas[0] ?? 'hide it'}`}
          className="mt-1.5 w-full resize-none rounded-xl border border-line px-3 py-2.5 text-[13px] leading-relaxed outline-none focus:border-accent"
        />
        <Button type="submit" variant="primary" className="mt-2 w-full" disabled={!text.trim() || busy}>{busy ? 'Working…' : 'Change the chart'}</Button>
        {!hasModel && <p className="mt-1.5 text-[11px] text-muted">Without a model, only set phrases work, such as these.</p>}
      </form>
      <div className="flex flex-wrap gap-1.5">{ideas.map((i) => <button key={i} disabled={busy} onClick={() => send(i)} className="cursor-pointer rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 hover:border-[#c3cbd5] hover:text-ink">{i}</button>)}</div>
      {said.length > 0 && <div className="space-y-2 rounded-xl border border-line bg-surface p-2">{said.map((c) => <ChatItemView key={c.id} compact item={c.kind === 'user' ? { ...c, text: c.text.replace(/ \(on ".*"\)$/, '') } : c} />)}</div>}
    </div>
  );
}

type TabProps = { tile: Tile; spec: ChartSpec; drawn?: Drawn; change: (p: ChartPatch) => void; tell: (r: Promise<ToolResult>) => Promise<void> };

function DataTab({ tile, spec, ctx, drawn, change, tell, dragged, setProblem }: TabProps & { ctx: EditContext; dragged: string | null; setProblem: (p: string) => void }) {
  const { dim, value } = slotsOf(spec);
  // The rows are named after what is seen: a chart whose categories run down the left has them on its Y axis.
  const flipped = (spec.mark === 'bar' || spec.mark === 'point') && !!dim && (drawn?.sideways ?? dim === 'y') !== (dim === 'y');
  const seen = (k: 'x' | 'y'): ChannelName => (flipped ? (k === 'x' ? 'y' : 'x') : k);
  const turn = () => {
    // Upright with many long names, the chart would turn itself back: turned labels keep it upright.
    const upright = drawn?.sideways ?? dim === 'y';
    const labels = upright && rotates({}, drawn?.shown ?? drawn?.categories, drawn?.longestLabel, drawn?.across) ? 'rotate' : 'auto';
    change({ ...(flipped ? {} : { x: spec.y, y: spec.x }), look: { labels } });
  };
  const drop = (at: ChannelName, as: 'dim' | 'value' | 'color') => (column: string) => {
    if (!columnsFor(as, spec.mark, ctx).some((f) => f.name === column)) {
      return setProblem(as === 'color' ? `${column} has more than ${MAX_COLORS} values, or isn't a category, so it can't be told apart by color.` : spec.mark === 'line' ? `${column} isn't a date, and a line runs over dates. Choose Bars first.` : `${column} can't go there in this kind of chart.`);
    }
    change(as === 'value' ? withValue(spec, at, { column }, ctx) : withColumn(spec, at, column, ctx));
  };
  const channel = (name: string, at: ChannelName) => (
    <Drop key={name} name={name} active={!!dragged} drop={drop(at, isValue(spec[at]) ? 'value' : 'dim')}>
      {isValue(spec[at])
        ? <ValueRow name={name} channel={spec[at]!} ctx={ctx} pick={(p) => change(withValue(spec, at, p, ctx))} />
        : <ColumnRow name={name} channel={spec[at]} mark={spec.mark} ctx={ctx} pick={(c) => change(withColumn(spec, at, c, ctx))} grain={(t) => change(withGrain(spec, at, t, ctx))} />}
    </Drop>
  );
  const at = value ?? 'x';
  return (
    <div className="space-y-3">
      {spec.mark === 'number' ? value && channel('Value', value)
        : spec.mark === 'table' ? <>{dim && channel('Group by', dim)}{value && channel('Value', value)}</>
          : <>
            {channel('X axis', seen('x'))}
            {spec.mark === 'histogram' ? <div className="rounded-xl border border-line p-3"><Row label="Y axis"><span className="text-muted">How many rows are in each bar</span></Row></div> : channel('Y axis', seen('y'))}
          </>}
      {spec.mark !== 'number' && <Drop name="Color" active={!!dragged} drop={drop('color', 'color')}><ColorRow channel={spec.color} mark={spec.mark} ctx={ctx} pick={(c) => change(c ? withColumn(spec, 'color', c, ctx) : { color: null })} /></Drop>}
      {spec.mark === 'bar' && <Row label=""><button className="cursor-pointer text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" onClick={turn}>Swap X and Y</button></Row>}
      {drawn?.type && (value || spec.mark === 'histogram') && <Row label="Axis name"><TextBox name="Axis name" value={spec[at]?.label ?? ''} placeholder="Its own name" save={(label) => change(withLabel(spec, at, label))} /></Row>}
      <Fold title="Filter" count={spec.filter?.length}><AddFilter tile={tile.id} ctx={ctx} tell={tell} /></Fold>
    </div>
  );
}

function StyleTab({ tile, spec, drawn, change, tell }: TabProps) {
  const id = tile.id, type = drawn?.type, set = settingsOf(spec), { value } = slotsOf(spec);
  const can = (o: (typeof DRAW_OPTIONS)[ShapeType][number]) => type != null && DRAW_OPTIONS[type].includes(o);
  if (!type) return <p className="text-muted">A table or a number has nothing to style. Choose another chart to see its options.</p>;
  return (
    <div className="space-y-3">
      <Row label="Color">
        {spec.color ? <span className="pt-1.5 text-muted">Each {refName(spec.color)} has its own.</span> : HUE_NAMES.map((h) => (
          <button key={h} aria-label={h} title={h} aria-pressed={set.hue === h} onClick={() => change({ look: { hue: h } })} className={cx('h-7 w-7 cursor-pointer rounded-full border-2', set.hue === h ? 'border-ink' : 'border-white hover:border-line')} style={{ background: HUES[h], boxShadow: 'inset 0 0 0 2px #fff' }} />
        ))}
      </Row>
      {spec.mark === 'line' && <Choice label="Line" value={set.curve} options={[['straight', 'Straight'], ['smooth', 'Smooth']]} pick={(x) => change({ look: { curve: x as 'straight' | 'smooth' } })} />}
      {can('relative') && <Choice label="Values" value={value && spec[value]?.relative ? 'relative' : 'plain'} options={[['plain', 'As is'], ['relative', 'vs average']]} pick={(x) => void tell(run('tile.relative', { tile: id, relative: x === 'relative' ? 'average' : 'none' }))} />}
      {can('scale') && <Choice label="Scale" value={set.scale} options={[['linear', 'Linear'], ['log', 'Log']]} pick={(x) => void tell(run('tile.scale', { tile: id, scale: x as 'linear' | 'log' }))} />}
      {can('topN') && <Choice label="Show" value={drawn?.shown ? String(drawn.shown) : 'all'} options={[['all', 'All'], ['10', 'Top 10'], ['15', '15'], ['25', '25']]} pick={(x) => void tell(run('tile.topN', x === 'all' ? { tile: id } : { tile: id, n: Number(x) }))} />}
      {can('sort') && <Choice label="Sort" value={set.sort ?? (drawn?.sideways ? 'value' : 'label')} options={[['label', 'Label'], ['value', 'Value']]} pick={(x) => void tell(run('tile.sort', { tile: id, by: x as 'value' | 'label' }))} />}
      {spec.mark === 'histogram' && spec.x && set.scale !== 'log' && <Choice label="Bars" value={String(typeof spec.x.bin === 'number' ? spec.x.bin : 'auto')} options={[['auto', 'Auto'], ['10', '10'], ['20', '20'], ['50', '50'], ['100', '100']]} pick={(x) => change(withBins(spec, x === 'auto' ? undefined : Number(x)))} />}
      {can('labels') && <Choice label="Labels" value={set.labels} options={[['auto', 'Auto'], ['rotate', 'Rotate'], ['hide', 'Hide']]} pick={(x) => void tell(run('tile.labels', { tile: id, labels: x as 'auto' | 'rotate' | 'hide' }))} />}
      <Choice label="Grid" value={set.grid ? 'on' : 'off'} options={[['on', 'Lines'], ['off', 'None']]} pick={(x) => change({ look: { grid: x === 'on' } })} />
      <Fold title="Highlights and lines" count={spec.notes?.length}><Notes tile={tile} notes={spec.notes ?? []} categories={type !== 'line-over-time' && type !== 'histogram'} tell={tell} /></Fold>
    </div>
  );
}

// ---------- one control each ----------

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span className="w-[66px] shrink-0 pt-2 text-muted">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

/** `options`: id, words, why it can't be picked, if it can't, and a small picture. */
function Choice({ label, value, options, pick, large }: { label: string; value: string; options: [string, string, string?, string?][]; pick: (v: string) => unknown; large?: boolean }) {
  return (
    <div className={large ? '' : 'flex items-center gap-2'}>
      <span className={large ? 'mb-1.5 block text-muted' : 'w-[66px] shrink-0 text-muted'}>{label}</span>
      {options.map(([id, text, why, d]) => (
        <button
          key={id} disabled={!!why} title={why || undefined} aria-pressed={id === value} onClick={() => void pick(id)}
          className={cx('inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium', large && 'mb-1 mr-1.5', why ? 'cursor-not-allowed border-line bg-[#f6f8fb] text-[#a9b3bf]' : 'cursor-pointer', !why && (id === value ? 'border-ink bg-ink text-white' : 'border-line bg-panel text-ink-2 hover:border-[#c3cbd5] hover:text-ink'))}
        >
          {d && <Icon d={d} />}{text}
        </button>
      ))}
    </div>
  );
}

/** Saved when you leave it or press Enter, so each keystroke isn't a step to undo. */
function TextBox({ name, value, placeholder, save, large }: { name: string; value: string; placeholder: string; save: (v: string) => void; large?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const done = () => { if (text.trim() !== value) save(text); };
  return <input aria-label={name} className={large ? 'h-8 w-full rounded-lg border border-transparent px-2 text-sm font-semibold outline-none hover:border-line focus:border-accent' : cx(FIELD, 'w-full')} maxLength={80} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && done()} />;
}

/** Columns in a drop-down, grouped by what they hold. */
function ColumnOptions({ columns, current, prefix = '' }: { columns: FieldInfo[]; current?: string | null; prefix?: string }) {
  const listed = columns.some((c) => c.name === current);
  return (
    <>
      {current && !listed && <option value={prefix + current}>{current}</option>}
      {KINDS.map(([types, title]) => {
        const some = columns.filter((c) => types.includes(c.type));
        return some.length > 0 && <optgroup key={title} label={title}>{some.map((c) => <option key={c.name} value={prefix + c.name}>{c.name}</option>)}</optgroup>;
      })}
    </>
  );
}

function ColumnRow({ name, channel, mark, ctx, pick, grain }: { name: string; channel?: Channel; mark: Mark; ctx: EditContext; pick: (column: string) => void; grain: (t: TimeUnit) => void }) {
  const column = columnOf(channel, ctx.brief);
  const time = channel && grains(channel, ctx);
  return (
    <Row label={name}>
      <select aria-label={name} className={cx(FIELD, 'flex-1')} value={column ?? ''} onChange={(e) => pick(e.target.value)}>
        {!column && <option value="">Choose a column</option>}
        <ColumnOptions columns={columnsFor('dim', mark, ctx)} current={column} />
      </select>
      {time && (
        <select aria-label={`${name}: group dates by`} className={FIELD} value={time.now ?? ''} onChange={(e) => grain(e.target.value as TimeUnit)}>
          {!time.now && <option value="">each date</option>}
          {time.can.map((t) => <option key={t} value={t}>by {t}</option>)}
        </select>
      )}
    </Row>
  );
}

function ValueRow({ name, channel, ctx, pick }: { name: string; channel: Channel; ctx: EditContext; pick: (p: { measure: string } | { column: string; aggregate?: Aggregate }) => void }) {
  const column = columnOf(channel, ctx.brief);
  const choose = (v: string) => pick(v.startsWith('m:') ? { measure: v.slice(2) } : { column: v.slice(2) });
  return (
    <Row label={name}>
      {column && (
        <select aria-label={`${name}: how to combine`} className={FIELD} value={channel.aggregate} onChange={(e) => pick({ column, aggregate: e.target.value as Aggregate })}>
          {aggregatesFor(ctx.fields[column]).map((a) => <option key={a} value={a}>{HOW[a]}</option>)}
        </select>
      )}
      <select aria-label={name} className={cx(FIELD, 'flex-1')} value={column ? `c:${column}` : `m:${refName(channel)}`} onChange={(e) => choose(e.target.value)}>
        <optgroup label="Ready-made">{ctx.measures.map((m) => <option key={m.id} value={`m:${m.id}`}>{m.label}</option>)}</optgroup>
        <ColumnOptions columns={columnsFor('value', 'bar', ctx)} current={column} prefix="c:" />
      </select>
    </Row>
  );
}

function ColorRow({ channel, mark, ctx, pick }: { channel?: Channel; mark: Mark; ctx: EditContext; pick: (column: string | null) => void }) {
  const columns = columnsFor('color', mark, ctx);
  const name = mark === 'table' ? 'Then by' : 'Color';
  if (!columns.length && !channel) return <Row label={name}><span className="text-muted">No column has {MAX_COLORS} values or fewer</span></Row>;
  return (
    <Row label={name}>
      <select aria-label={name} title={`Columns with up to ${MAX_COLORS} values`} className={cx(FIELD, 'flex-1')} value={columnOf(channel, ctx.brief) ?? ''} onChange={(e) => pick(e.target.value || null)}>
        <option value="">None</option>
        <ColumnOptions columns={columns} current={columnOf(channel, ctx.brief)} />
      </select>
    </Row>
  );
}

function Fold({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-line pt-2">
      <button className="flex w-full cursor-pointer items-center gap-1.5 text-left text-ink-2 hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden className="w-3">{open ? '▾' : '▸'}</span><span>{title}</span>{!!count && <em className="not-italic text-muted">({count})</em>}
      </button>
      {open && <div className="mt-2 space-y-2">{children}</div>}
    </div>
  );
}

// ---------- notes ----------

const noteWords = (n: Note) => (n.kind === 'highlight' ? `Highlight: ${[n.top && `${n.top} highest`, n.bottom && `${n.bottom} lowest`, ...(n.categories ?? [])].filter(Boolean).join(', ')}`
  : n.kind === 'callout' ? `${n.category}: ${n.text}` : `Line: ${n.label}${n.value === 'overall' ? '' : ` at ${n.value}`}`);
const noteArgs = (n: Note) => (n.kind === 'line' ? { kind: n.kind, label: n.label, ...(n.value === 'overall' ? { overall: true } : { value: n.value }) } : { ...n });

function Notes({ tile, notes, categories, tell }: { tile: Tile; notes: Note[]; categories: boolean; tell: (r: Promise<ToolResult>) => Promise<void> }) {
  const [names, setNames] = useState<string[]>([]);
  const [line, setLine] = useState({ value: '', label: '' });
  const [callout, setCallout] = useState({ category: '', text: '' });
  const shape = tileShape(tile);
  const sql = categories && shape ? rankQuery(shape, viewFor(tile.id)) : null;
  useEffect(() => {
    let live = true;
    if (sql) void query(`${sql} LIMIT 200`, 'Categories to write a note on').then((r) => live && setNames(r.flatMap((x) => (x.c == null ? [] : [String(x.c)]))), () => {});
    return () => { live = false; };
  }, [sql]);
  const write = (next: Note[]) => tell(run('chart.annotate', { tile: tile.id, notes: next.map(noteArgs), clear: true }));
  const rank = notes.find((n) => n.kind === 'highlight' && (n.top || n.bottom)) as Extract<Note, { kind: 'highlight' }> | undefined;
  const others = notes.filter((n) => n !== rank);
  const highlight = (x: string) => write([...others, ...(x === 'none' ? [] : [{ kind: 'highlight' as const, ...(x !== 'low' ? { top: 3 } : {}), ...(x !== 'high' ? { bottom: 3 } : {}) }])]);
  return (
    <>
      {categories && <Choice label="Highlight" value={!rank ? 'none' : rank.top && rank.bottom ? 'both' : rank.top ? 'high' : 'low'} options={[['none', 'None'], ['high', '3 highest'], ['low', '3 lowest'], ['both', 'Both']]} pick={highlight} />}
      <form className="contents" onSubmit={(e) => { e.preventDefault(); void write([...notes, { kind: 'line', value: Number(line.value), label: line.label.trim() }]).then(() => setLine({ value: '', label: '' })); }}>
        <Row label="Line at">
          <input aria-label="Line value" type="number" step="any" required placeholder="Value" className={cx(FIELD, 'w-24')} value={line.value} onChange={(e) => setLine({ ...line, value: e.target.value })} />
          <input aria-label="Line name" required maxLength={40} placeholder="Name, e.g. Target" className={cx(FIELD, 'w-36')} value={line.label} onChange={(e) => setLine({ ...line, label: e.target.value })} />
          <button className="cursor-pointer font-medium text-accent hover:underline">Add line</button>
        </Row>
      </form>
      {categories && (
        <form className="contents" onSubmit={(e) => { e.preventDefault(); void write([...notes, { kind: 'callout', category: callout.category, text: callout.text.trim() }]).then(() => setCallout({ category: '', text: '' })); }}>
          <Row label="Note on">
            <select aria-label="Note on" required className={cx(FIELD, 'w-24')} value={callout.category} onChange={(e) => setCallout({ ...callout, category: e.target.value })}>
              <option value="">Which</option>{names.map((n) => <option key={n}>{n}</option>)}
            </select>
            <input aria-label="Note text" required maxLength={40} placeholder="A few words" className={cx(FIELD, 'w-36')} value={callout.text} onChange={(e) => setCallout({ ...callout, text: e.target.value })} />
            <button className="cursor-pointer font-medium text-accent hover:underline">Add note</button>
          </Row>
        </form>
      )}
      {others.length > 0 && (
        <ul className="space-y-1">
          {others.map((n, i) => (
            <li key={i} className="flex items-center gap-2 rounded bg-[#f5f7fa] px-2 py-1"><em className="min-w-0 flex-1 truncate not-italic">{noteWords(n)}</em>
              <button aria-label="Remove this note" className="cursor-pointer text-muted hover:text-ink" onClick={() => void write(notes.filter((x) => x !== n))}>✕</button></li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- filters ----------

/** As many values as can be ticked: the tool takes at most this many. */
const MOST_PICKED = 60;

function AddFilter({ tile, ctx, tell }: { tile: string; ctx: EditContext; tell: (r: Promise<ToolResult>) => Promise<void> }) {
  const [column, setColumn] = useState('');
  const [on, setOn] = useState('chart');
  const [how, setHow] = useState<'keep' | 'drop'>('keep');
  const [picked, setPicked] = useState<string[]>([]);
  const [range, setRange] = useState({ min: '', max: '' });
  const [find, setFind] = useState('');
  const [values, setValues] = useState<string[] | null>(null);
  const f = ctx.fields[column];
  const ranged = f?.type === 'number' || f?.type === 'time';
  const scope = on === 'chart' ? tile : 'dashboard';
  // One filter per column: choosing a column that has one starts from it.
  const choose = (name: string, where = scope) => {
    const now = filtersOn(where).find((x) => { try { return filterColumn(x, ctx.brief) === name; } catch { return false; } });
    setColumn(name); setFind(''); setValues(null);
    setHow(now?.drop ? 'drop' : 'keep');
    setPicked(now ? filterValues(now).map(String) : []);
    setRange({ min: String(now?.min ?? ''), max: String(now?.max ?? '') });
  };
  const view = quoteIdent(pack().viewName), col = quoteIdent(column);
  const listSql = column && !ranged ? `SELECT CAST(${col} AS VARCHAR) AS v FROM ${view} WHERE ${col} IS NOT NULL${find ? ` AND contains(lower(CAST(${col} AS VARCHAR)), lower('${find.replaceAll("'", "''")}'))` : ''} GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 100` : '';
  useEffect(() => {
    if (!listSql) return;
    let live = true;
    const wait = setTimeout(() => void query(listSql, 'Values to filter by').then((r) => live && setValues(r.map((x) => String(x.v))), () => {}), 150);
    return () => { live = false; clearTimeout(wait); };
  }, [listSql]);
  const listed = useMemo(() => [...new Set([...picked, ...(values ?? [])])], [picked, values]);
  const ready = ranged ? range.min !== '' || range.max !== '' : picked.length > 0;
  const apply = () => tell(run('filter.set', { on: scope, column, ...(ranged ? { ...(range.min ? { min: range.min } : {}), ...(range.max ? { max: range.max } : {}) } : { [how]: picked }) })).then(() => undefined);
  return (
    <>
      <Choice label="For" value={on} options={[['chart', 'This chart'], ['all', 'Whole dashboard']]} pick={(x) => { setOn(x); if (column) choose(column, x === 'chart' ? tile : 'dashboard'); }} />
      <Row label="Column">
        <select aria-label="Filter column" className={cx(FIELD, 'flex-1')} value={column} onChange={(e) => choose(e.target.value)}>
          {!column && <option value="">Choose a column</option>}
          <ColumnOptions columns={Object.values(ctx.fields)} />
        </select>
      </Row>
      {column && (ranged ? (
        <Row label="Between">
          {(['min', 'max'] as const).map((k) => <input key={k} aria-label={k === 'min' ? 'From' : 'To'} type={f!.type === 'time' ? 'date' : 'number'} step={f!.type === 'time' ? undefined : 'any'} placeholder={k === 'min' ? 'From' : 'To'} className={cx(FIELD, 'w-36')} value={range[k]} onChange={(e) => setRange({ ...range, [k]: e.target.value })} />)}
        </Row>
      ) : (
        <>
          <Choice label="Rows" value={how} options={[['keep', 'Only these'], ['drop', 'All except these']]} pick={(x) => setHow(x as 'keep' | 'drop')} />
          <input aria-label="Find a value" placeholder="Find a value" className={cx(FIELD, 'w-full')} value={find} onChange={(e) => setFind(e.target.value)} />
          <div className="max-h-36 overflow-y-auto rounded border border-line p-1.5">
            {!values ? <p className="text-muted">Loading…</p> : !listed.length ? <p className="text-muted">No value matches.</p> : listed.map((v) => (
              <label key={v} className="flex cursor-pointer items-center gap-1.5 py-0.5">
                <input type="checkbox" checked={picked.includes(v)} disabled={!picked.includes(v) && picked.length >= MOST_PICKED} onChange={(e) => setPicked(e.target.checked ? [...picked, v] : picked.filter((x) => x !== v))} />
                <em className="truncate not-italic">{v || '(blank)'}</em>
              </label>
            ))}
          </div>
        </>
      ))}
      {column && <div className="flex justify-end"><Button size="sm" disabled={!ready} onClick={() => void apply()}>Apply filter</Button></div>}
    </>
  );
}
