// Words on the dashboard: its header, the headings, text and notes between the charts, and the line under a chart's title.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { sqlBehind, useApp } from '../app/store';
import { trustWords } from '../core/trust';
import { useTrust } from './Trust';
import { run, titleOf } from '../tools';
import { optionLabel } from '../core/brief';
import { dataThrough } from '../core/freshness';
import { MAX_TEXT, type BlockSource, type TextStyle, type Tile } from '../core/layout';
import type { ShownTakeaway } from '../core/takeaway';
import type { BriefField } from '../core/types';
import { create } from 'zustand';
import type { CardTile } from './primitives';
import { Icon, type IconName } from './icons';
import { KpiDetailPicker } from './Kpis';
import { SqlBlock } from './SqlBlock';
import { cx, useDismiss, keptIn } from './primitives';
import { Words } from './Words';
import { int } from './format';

/** @guide arrange 42 A control bar
 * In the ⋯ menu, [[Add]] a **Control bar**: date range buttons, segment pills and [[Reset]] in one row, for the few filters people use most. It sets the same filters as the ones beside the charts, so every chart and number follows. It is moved and removed like a chart.
 */

/** @guide arrange 40 Make it read like a report
 * - **Title and takeaway.** Open the ⋯ at the top right of the dashboard. Under [[Add]], a **Title** names it, and a **Takeaway** is one line under that: what someone should remember.
 * - **Headings and text.** The same menu puts a heading or a text between the charts. Text takes simple Markdown: lists, **bold**, links.
 * - **Takeaways.** Each chart has a line under its title that DataPier works out from the rows you see, with or without a model. It follows your filters and selections. Click it, or [[Add a takeaway]] in the chart's ⋯ menu, to write your own in its place.
 *
 * Words an AI wrote are marked [[Suggested]] until you accept or edit them. While a filter or a selection is on, each gives way to a line DataPier works out from the rows you see; the AI's words come back when you clear it, and that is when you can accept them. What you wrote, edited or accepted never changes.
 */

/** @guide arrange 45 Keep notes beside the charts
 * In the ⋯ menu, [[Add]] a **Note** for what you want to remember or do: action items, questions, what someone said. `- [ ] Call Priya` makes a box to tick.
 *
 * Notes are yours. They stay in this browser and are left out of links you share. [[Use on dashboard]] turns one into text that everyone sees.
 */

const LABEL = { heading: 'Heading', plain: 'Text', callout: 'Callout', note: 'Note' } as const;
type Kind = keyof typeof LABEL;
/** The blocks that hold words. A control bar is drawn by Filters.tsx. */
export type WordsSource = Exclude<BlockSource, { kind: 'controls' }>;
const kindOf = (s: WordsSource): Kind => (s.kind === 'heading' ? 'heading' : s.style);

export const IconButton = ({ icon, label, onClick, expanded }: { icon: IconName; label: string; onClick: () => void; expanded?: boolean }) => (
  <button type="button" aria-label={label} title={label} aria-expanded={expanded} onClick={onClick} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-wash hover:text-ink"><Icon name={icon} size={14} /></button>
);

/** Writes or edits a block. ⌘ Enter or a click elsewhere saves, Esc puts it back. */
function BlockEditor({ kind, start = '', save, close }: { kind: Kind; start?: string; save: (text: string) => Promise<string | null>; close: () => void }) {
  const [text, setText] = useState(start);
  const [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const over = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  useEffect(() => { const el = box.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  const finish = async () => {
    if (over.current) return;
    over.current = true;
    // Saved before the editor goes, so the old words don't flash.
    const problem = text.trim() && text.trim() !== start ? await save(text) : null;
    if (problem) { over.current = false; setError(problem); } else close();
  };
  return (
    <div>
      <textarea
        ref={box} rows={kind === 'heading' ? 1 : 3} value={text} maxLength={kind === 'heading' ? 80 : MAX_TEXT} aria-label={LABEL[kind]}
        placeholder={kind === 'heading' ? 'Heading' : kind === 'note' ? 'A note to yourself. "- [ ] " starts a to-do' : 'Write something. "- " starts a list, **bold**'}
        onChange={(e) => setText(kind === 'heading' ? e.target.value.replace(/\n/g, ' ') : e.target.value)}
        onBlur={() => void finish()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); over.current = true; close(); }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && (kind === 'heading' || e.metaKey || e.ctrlKey)) { e.preventDefault(); void finish(); }
        }}
        className={cx('block w-full resize-none bg-transparent outline-none placeholder:text-hint', kind === 'heading' ? 'text-[16px] font-semibold leading-6' : 'text-[13px] leading-[22px]')}
      />
      {error && <p role="alert" className="text-[12px] text-bad">{error}</p>}
    </div>
  );
}

const writeText = async (kind: Kind, text: string, at: { block?: string; above?: string }): Promise<string | null> => {
  const r = kind === 'heading' ? await run('block.heading', { text, ...at }) : await run('block.text', { text, style: kind, ...at });
  return r.ok ? null : r.error;
};

/** A new block, written where it will be: over the first chart. Nothing is added until it has words. */
export function NewBlock({ kind, above, close }: { kind: Kind; above?: string; close: () => void }) {
  return (
    <div className={cx('rounded-xl border px-4 py-3', kind === 'note' ? 'border-dashed border-edge' : 'border-line')}>
      <p className="mb-1 text-[11px] text-muted">New {LABEL[kind].toLowerCase()}</p>
      <BlockEditor kind={kind} save={(text) => writeText(kind, text, { above })} close={close} />
    </div>
  );
}

/** A heading, text or note on the grid. */
export function BlockTile({ tile, source, card, className }: { tile: Tile; source: WordsSource; card: CardTile; className?: string }) {
  const [editing, setEditing] = useState(false);
  const kind = kindOf(source);
  const suggested = source.kind === 'text' && source.suggested;
  const tick = (n: number) => {
    let i = -1;
    const text = source.text.replace(/^(\s*(?:[-*•]|\d+[.)])\s+\[)([ xX])(\])/gm, (all, a: string, was: string, b: string) => (++i === n ? `${a}${was === ' ' ? 'x' : ' '}${b}` : all));
    void writeText(kind, text, { block: tile.id });
  };
  const restyle = (style: TextStyle) => void run('block.text', { text: source.text, style, block: tile.id });
  return (
    <section
      data-tile={tile.id} data-block={kind} aria-label={`${LABEL[kind]}: ${titleOf(tile.id)}`} style={card.place}
      className={cx('group/card relative min-w-0', kind === 'note' && 'rounded-xl border border-dashed border-edge', kind === 'callout' && 'border-l-2 border-ink', className)}
    >
      <div data-body className={cx(kind === 'note' ? 'px-4 pb-3 pt-2' : kind === 'callout' ? 'px-4 py-1' : '')}>
        {kind === 'note' && <p className="mb-0.5 text-[11px] font-medium text-muted">Note · only you see it</p>}
        {editing ? <BlockEditor kind={kind} start={source.text} save={(text) => writeText(kind, text, { block: tile.id })} close={() => setEditing(false)} />
          : source.kind === 'heading' ? <h2 className="text-[16px] font-semibold leading-6 tracking-[-0.01em]" onDoubleClick={card.grab && (() => setEditing(true))}>{source.text}</h2>
            : <div onDoubleClick={card.grab && (() => setEditing(true))}><Words text={source.text} onTick={tick} className="text-[13px] leading-[22px]" /></div>}
        {suggested && !editing && <p className="mt-1"><Suggested on={tile.id} /></p>}
      </div>
      {!editing && card.grab && (
        <div className="quiet">
          <span data-grip onPointerDown={card.grab} title="Drag to move" className="flex h-6 w-5 cursor-grab touch-none items-center justify-center text-muted hover:text-ink"><Icon name="grip" size={14} /></span>
          <IconButton icon="edit" label={`Edit this ${LABEL[kind].toLowerCase()}`} onClick={() => setEditing(true)} />
          {(kind === 'plain' || kind === 'callout') && <IconButton icon="callout" label={kind === 'plain' ? 'Make it stand out' : 'Make it plain text'} onClick={() => restyle(kind === 'plain' ? 'callout' : 'plain')} />}
          {kind === 'note' && <button className="h-6 cursor-pointer whitespace-nowrap rounded-md px-1.5 text-[12px] text-ink-2 hover:bg-wash hover:text-ink" title="Turn it into text that is shared with the dashboard" onClick={() => restyle('plain')}>Use on dashboard</button>}
          <IconButton icon="bin" label={`Remove this ${LABEL[kind].toLowerCase()}`} onClick={() => void run('layout.removeTile', { tile: tile.id })} />
        </div>
      )}
      {card.edges}
    </section>
  );
}

/** What "Suggested" says while a line about the rows on screen stands in for an AI's words. */
export const COMPUTED = "Worked out from the rows shown now. The AI's own words are back, to accept or edit, when you clear the filters and the selection.";
/** Says that an AI wrote these words, until a person accepts them. `computed`: its words are away, so there is nothing to accept. */
function Suggested({ on, computed }: { on: string; computed?: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px]">
      <span className="rounded bg-wash px-1.5 py-px font-medium text-ink-2" title={computed ? COMPUTED : 'An AI wrote this. Check it against the chart.'}>Suggested</span>
      {!computed && <button className="cursor-pointer text-ink-2 underline decoration-edge underline-offset-2 hover:text-ink" onClick={() => void run('block.accept', { on })}>Accept</button>}
    </span>
  );
}

/** A line of text that turns into a box when clicked. An empty one takes the line away. */
function LineEdit({ value, label, placeholder, className, max, save, open, onClose, lines = 1 }: { value: string; label: string; placeholder: string; className?: string; max: number; save: (text: string) => unknown; open?: boolean; onClose?: () => void; /** How many lines it shows before it is cut short. */ lines?: 1 | 2 }) {
  const [draft, setDraft] = useState<string | null>(open ? value : null);
  const cancelled = useRef(false);
  /** The words it opened with: a filter can change what is shown while it is open, and that is no edit. */
  const start = useRef(value);
  const close = () => { setDraft(null); onClose?.(); };
  if (draft === null) return <button type="button" title={value ? `${value}\nClick to edit` : label} aria-label={value ? `${label}: ${value}` : label} onClick={() => { cancelled.current = false; start.current = value; setDraft(value); }} className={cx('max-w-full cursor-text rounded text-left hover:bg-wash', lines === 2 ? 'line-clamp-2' : 'block truncate', !value && 'text-hint', className)}>{value || placeholder}</button>;
  return (
    <input
      autoFocus value={draft} maxLength={max} aria-label={label} placeholder={placeholder} className={cx('block w-full rounded bg-transparent outline-none ring-1 ring-edge', className)}
      onPointerDown={(e) => e.stopPropagation()} onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (!cancelled.current && draft.trim() !== start.current) save(draft.trim()); close(); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelled.current = true; close(); }
      }}
    />
  );
}

/**
 * What to take from a chart, under its title beside a rule, set as Brief sets it, and written in place. Two lines, always
 * as high. `room`: a card beside it has one, so this one keeps the space and the plots stay level.
 */
export function ChartTakeaway({ tile, takeaway, room, editing, onClose }: { tile: string; takeaway?: ShownTakeaway; room: boolean; editing: boolean; onClose: () => void }) {
  if (!takeaway && !editing) return room ? <div aria-hidden className="mt-2 h-11" /> : null;
  return (
    <div data-takeaway className="mt-2 flex h-11 min-w-0 items-start gap-2 border-l-2 border-ink pl-3" onPointerDown={(e) => e.stopPropagation()}>
      <div className="min-w-0 flex-1">
        <LineEdit key={String(editing)} open={editing} onClose={onClose} value={takeaway?.text ?? ''} label="Takeaway" placeholder="What should someone take from this chart?" max={160} lines={2} className="text-[14px] leading-[22px] text-ink" save={(text) => run('chart.takeaway', { tile, text })} />
      </div>
      {!editing && takeaway?.suggested && <span className="flex shrink-0 pt-0.5"><Suggested on={tile} computed={takeaway.computed} /></span>}
    </div>
  );
}

/** What a chart's numbers mean: each definition behind it, and whether anyone confirmed it. */
export function ChartInfo({ title, fields }: { title: string; fields: BriefField[] }) {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(0);
  const box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  if (!fields.length) return null;
  return (
    <span ref={box} className="relative shrink-0" onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" aria-expanded={open} aria-label={`What "${title}" means`} title="What these numbers mean" onClick={(e) => { setLeft(keptIn(e.currentTarget, 256)); setOpen(!open); }} className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-muted hover:text-ink"><Icon name="info" size={13} /></button>
      {open && (
        <span style={{ left }} className="menu absolute top-6 z-30 block w-64 cursor-default space-y-1.5 p-3 text-left text-[12px]">
          <span className="block font-medium">What these numbers mean</span>
          <Definitions fields={fields} />
        </span>
      )}
    </span>
  );
}

const Definitions = ({ fields }: { fields: BriefField[] }) => fields.map((f) => (
  <span key={f.id} className="block text-ink-2">{f.label}: <span className="text-ink">{optionLabel(f)}</span> <span className={f.status === 'confirmed' ? 'text-good' : 'text-warn'}>({f.status})</span></span>
));

const n = (x: number) => x.toLocaleString('en-US');

/**
 * Where a chart's numbers come from, in words: the file and the rows the chart uses, then how those came about. `kept`:
 * the rows the definitions keep (none for your own SQL, which reads what it reads). `own`: what the chart's own filter keeps.
 */
export function sourceFacts({ fileName, profile, kept, own }: { fileName: string; profile: { rows: number; totalRows?: number; live?: boolean } | null; kept: number | null; own?: number }): { rows: string; where: string; details: string[] } {
  if (!profile) return { rows: '', where: '', details: [] };
  const details: string[] = [];
  if (profile.totalRows) details.push(`${fileName} was cut to the first ${n(profile.rows)} of ${n(profile.totalRows)} rows.`);
  if (kept != null && kept < profile.rows) details.push(`The definitions leave out ${n(profile.rows - kept)} of its ${n(profile.rows)} rows.`);
  if (own != null) details.push(`This chart's own filter keeps ${n(own)} of them.`);
  return { rows: `${n(own ?? kept ?? profile.rows)} rows`, where: profile.live ? 'live' : 'in this browser', details };
}

/**
 * Where a chart's numbers come from, in the pane on the right: the file and its rows, the definitions behind the chart and
 * whether each is confirmed, and the query. In the chart's options, and on its own while a chart is selected.
 */
export function ChartSource({ tile, fields }: { tile: Tile; fields: BriefField[] }) {
  const fileName = useApp((s) => s.fileName);
  const profile = useApp((s) => s.profile);
  // Your own SQL reads what it reads; every other chart reads the rows the definitions keep.
  const kept = useApp((s) => (tile.source.kind === 'sql' ? null : s.keptRows));
  const own = useApp((s) => s.tileRows?.[tile.id]);
  return <SourceDetails fileName={fileName} facts={sourceFacts({ fileName, profile, kept, own })} fields={fields} sql={sqlBehind(tile)} asked={tile.source.kind === 'chart' ? tile.source.asked : undefined} />;
}

export function SourceDetails({ fileName, facts, fields, sql, asked }: { fileName: string; facts: ReturnType<typeof sourceFacts>; fields: BriefField[]; sql: string | null; /** For a pinned answer: the question. */ asked?: { question: string; explanation: string } }) {
  return (
    <section data-source aria-label="Where these numbers come from" className="space-y-2 text-[12px]">
      <h3 className="text-muted">Where these numbers come from</h3>
      <p><b className="font-medium text-ink">{fileName}</b>{facts.rows && <span className="text-ink-2"> · {facts.rows} · {facts.where}</span>}</p>
      {asked && <p data-asked className="text-ink-2">Asked: <span className="text-ink">{asked.question}</span>{asked.explanation && <> {asked.explanation}</>}</p>}
      {facts.details.length > 0 && <p className="text-ink-2">{facts.details.join(' ')}</p>}
      {fields.length > 0 && <div className="space-y-1"><Definitions fields={fields} /></div>}
      {sql ? <SqlBlock sql={sql} /> : <p className="text-muted">No query: this chart can't be read as a table.</p>}
    </section>
  );
}

/** What the last download did, said at the foot of the screen for a few seconds. */
const useSaid = create<{ words: string; bad?: boolean; at: number }>(() => ({ words: '', at: 0 }));
export async function download(tool: 'export.png' | 'export.csv', tile?: string) {
  const r = await run(tool, (tile ? { tile } : {}) as { tile: string });
  const got = r.ok ? (r.result as { file: string; rows?: number; leftOut?: string[] }) : null;
  const words = !got ? (r as { error: string }).error
    : `Saved ${got.file}${got.rows === undefined ? '' : ` · ${int(got.rows)} rows`}${got.leftOut?.length ? ` · without ${got.leftOut.join(', ')}, which may say who someone is` : ''}`;
  useSaid.setState({ words, bad: !got, at: Date.now() });
}
export function DownloadSaid() {
  const { words, bad, at } = useSaid();
  useEffect(() => {
    if (!at) return;
    const wait = setTimeout(() => useSaid.setState({ words: '', at: 0 }), 6000);
    return () => clearTimeout(wait);
  }, [at]);
  return <div role="status" data-download-said className={cx('menu fixed bottom-24 left-1/2 z-50 max-w-[calc(100vw-32px)] -translate-x-1/2 px-3 py-2 text-[12px]', bad ? 'text-bad' : 'text-ink', !words && 'hidden')}>{words}</div>;
}

/** In Brief, where there is no ⋯ menu: the chart as a picture or a table. */
export function DownloadMenu({ tile }: { tile: string }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div ref={box} className="relative">
      <IconButton icon="download" label="Download this chart" expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="menu absolute right-0 top-7 z-30 min-w-36 p-1">
          {(['png', 'csv'] as const).map((as) => <button key={as} className="block w-full cursor-pointer whitespace-nowrap rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-wash" onClick={() => { setOpen(false); void download(`export.${as}`, tile); }}>Download {as.toUpperCase()}</button>)}
        </div>
      )}
    </div>
  );
}

/** A chart's own menu: what is used less often than Ask and Edit. */
export function CardMenu({ tile, takeaway, changed, onTakeaway, onSpec }: { tile: string; takeaway: boolean; changed: boolean; onTakeaway?: () => void; onSpec?: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const item = 'block w-full cursor-pointer whitespace-nowrap rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-wash';
  const pick = (go: () => void) => () => { setOpen(false); go(); };
  return (
    <div ref={box} className="relative">
      <IconButton icon="more" label="More for this chart" expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="menu absolute right-0 top-7 z-30 min-w-44 p-1">
          {onTakeaway && <button className={item} onClick={pick(onTakeaway)}>{takeaway ? 'Edit the takeaway' : 'Add a takeaway'}</button>}
          {onSpec && <button className={item} onClick={pick(onSpec)}>Edit as spec…</button>}
          <button className={item} onClick={pick(() => void download('export.png', tile))}>Download PNG</button>
          <button className={item} onClick={pick(() => void download('export.csv', tile))}>Download CSV</button>
          <button className={item} onClick={pick(() => void run('tile.hide', { tile, hidden: 'yes' }))}>Hide this chart</button>
          {changed && <button className={item} onClick={pick(() => void run('tile.reset', { tile }))}>Reset to default</button>}
        </div>
      )}
    </div>
  );
}

/** Its name and what to remember, once someone has written them: the data's own name is on the workspace line. */
export function DashboardTitle({ takeaway, writing, done }: { /** As it reads now (ui/takeaways.ts). */ takeaway?: ShownTakeaway; /** The line being written for the first time. */ writing: 'title' | 'takeaway' | null; done: () => void }) {
  const header = useApp((s) => s.history.present.layout.header);
  if (!header?.title && !takeaway && !writing) return null;
  return (
    <header className="min-w-0">
      {(header?.title || writing === 'title') && (
        <h1><LineEdit key={String(writing === 'title')} open={writing === 'title'} onClose={done} value={header?.title ?? ''} label="Dashboard title" placeholder="Name this dashboard" max={80} className="text-[20px] font-semibold leading-7 tracking-[-0.015em]" save={(text) => run('layout.header', { title: text })} /></h1>
      )}
      {(takeaway || writing === 'takeaway') && (
        <div className="mt-0.5 flex min-w-0 items-center gap-2">
          <div className={writing === 'takeaway' ? 'min-w-0 flex-1' : 'min-w-0'}><LineEdit key={String(writing === 'takeaway')} open={writing === 'takeaway'} onClose={done} value={takeaway?.text ?? ''} label="Dashboard takeaway" placeholder="What should someone remember?" max={160} className="text-[14px] leading-6 text-ink-2" save={(text) => run('layout.header', { takeaway: text })} /></div>
          {writing !== 'takeaway' && takeaway?.suggested && <Suggested on="dashboard" computed={takeaway.computed} />}
        </div>
      )}
    </header>
  );
}

/**
 * How far to trust the dashboard: "Draft", or the published version, always in sight, with what is behind it one click away. A check that failed
 * is said beside it, never only inside.
 */
export function TrustStatus({ checks, failed, assumed, onDefinitions, questions, asking, onQuestions, onChecks }: { /** The questions are open on the page. */ asking: boolean; checks: string; failed: string; assumed: number; onDefinitions: () => void; questions: number; onQuestions: () => void; /** Not for a Viewer: the checks are in Build. */ onChecks?: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  const [left, setLeft] = useState(0);
  const { profile, brief, kept, focus } = { profile: useApp((s) => s.profile), brief: useApp((s) => s.history.present.brief), kept: useApp((s) => s.keptRows), focus: useApp((s) => s.focus) };
  const through = dataThrough(brief, profile), trust = useTrust(), words = trustWords(trust, through), draft = trust.kind === 'draft';
  const badge = draft ? 'Draft' : trust.kind === 'verified' ? `✓ v${trust.at.version}` : `v${trust.at.version}`;
  const pick = (go: () => void) => () => { setOpen(false); go(); };
  const row = 'flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-ink hover:bg-wash';
  const next = <span aria-hidden className="text-muted">›</span>;
  return (
    <span ref={box} className="relative flex shrink-0 items-center gap-2 text-[12px]" role="status">
      <button aria-expanded={open} aria-label={words} title="How far to trust these numbers" onClick={(e) => { setLeft(keptIn(e.currentTarget, 288)); setOpen(!open); }} className={cx('cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium hover:underline hover:underline-offset-2', draft ? 'bg-warn-soft text-warn' : 'bg-good-soft text-good')}>{badge}</button>
      {failed && (onChecks ? <button title="See every check" onClick={onChecks} className="cursor-pointer whitespace-nowrap text-bad hover:underline hover:underline-offset-2">{failed}</button> : <span className="whitespace-nowrap text-bad">{failed}</span>)}
      {open && (
        <span style={{ left }} className="menu absolute top-7 z-40 block w-72 p-1 text-[12px]">
          <span className={cx('block px-2 pb-1 pt-1.5 font-medium', draft ? 'text-warn' : 'text-good')}>{words}</span>
          {!focus && <button className={row} title="What the numbers mean" onClick={pick(onDefinitions)}>{assumed ? `${assumed} assumed ${assumed === 1 ? 'definition' : 'definitions'}` : 'Definitions'}{next}</button>}
          {!focus && (asking || questions > 0) && <button className={row} onClick={pick(onQuestions)}>{asking ? 'Close the questions' : `Answer ${questions} question${questions > 1 ? 's' : ''}`}{next}</button>}
          {onChecks && <button className={row} title="See every check" onClick={pick(onChecks)}>{checks}{next}</button>}
          {profile && <span className="mt-1 block border-t border-line px-2 py-1.5 leading-5 text-muted">{int(kept ?? profile.rows)}{kept != null && kept < profile.rows ? ` of ${int(profile.rows)}` : ''} rows used{through && <><br />Data through {through}</>}</span>}
        </span>
      )}
    </span>
  );
}

/** @guide arrange 50 Everything else for the dashboard
 * The ⋯ at the top right of the dashboard adds a chart, a title or a text, sets up a prediction.
 */

/** What is used now and then, in one menu: add something, predict something, or put the menus away. */
export function DashboardMenu({ onAdd, onChart, onControls, onLine, onPredict, live, fixes }: { onAdd: (kind: Kind) => void; onChart: () => void; /** Left out when there is one already. */ onControls?: () => void; onLine: (line: 'title' | 'takeaway') => void; onPredict?: () => void; live: boolean; /** How many charts have a readability fix waiting. */ fixes: number }) {
  const header = useApp((s) => s.history.present.layout.header);
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  type Item = { label: string; about: string; go: () => void; name?: string; off?: boolean };
  const add: Item[] = [
    { label: 'Chart', about: 'Then choose what it shows', go: onChart },
    ...(onControls ? [{ label: 'Control bar', about: 'Dates, segments and Reset', go: onControls }] : []),
    { label: 'Heading', about: 'Starts a section', go: () => onAdd('heading') },
    { label: 'Text', about: 'Explains, for everyone', go: () => onAdd('plain') },
    { label: 'Note', about: 'Only for you, never shared', go: () => onAdd('note') },
    ...(header?.title ? [] : [{ label: 'Title', about: 'Names the dashboard', go: () => onLine('title') }]),
    ...(header?.takeaway ? [] : [{ label: 'Takeaway', about: 'One line under the title', go: () => onLine('takeaway') }]),
  ].map((x) => ({ ...x, name: `Add ${x.label.toLowerCase()}` }));
  const rest: Item[] = [
    ...(onPredict ? [{ label: 'Predict…', about: live ? 'Copy the rows into this browser first' : 'A model that predicts something for each row', go: onPredict, off: live }] : []),
    ...(live ? [] : [{ label: 'Download rows (CSV)', about: 'What the filters leave', go: () => void download('export.csv') }]),
    ...(fixes ? [{ label: 'Apply suggested fixes', about: `Makes ${fixes} ${fixes === 1 ? 'chart' : 'charts'} easier to read`, go: () => void run('tile.applySuggestions', {}) }] : []),
  ];
  const row = (x: Item) => (
    <button key={x.label} aria-label={x.name ?? x.label} disabled={x.off} className="flex w-full cursor-pointer items-baseline gap-3 rounded-md px-2 py-1.5 text-left hover:bg-wash disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent" onClick={() => { setOpen(false); x.go(); }}>
      <span className="shrink-0 text-[13px] text-ink">{x.label}</span><span className="ml-auto truncate text-[11px] text-muted">{x.about}</span>
    </button>
  );
  return (
    <div ref={box} className="relative shrink-0">
      <button aria-label="More for this dashboard" title="Add, predict, headline numbers" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-wash hover:text-ink"><Icon name="more" /></button>
      {open && (
        <div className="menu absolute right-0 top-8 z-30 w-80 max-w-[calc(100vw-32px)] p-1">
          <p className="px-2 pb-0.5 pt-1.5 text-[11px] text-muted">Add</p>
          {add.map(row)}
          <div className="mx-2 my-1 border-t border-line" />
          {rest.map(row)}
          <div className="mx-2 my-1 border-t border-line" />
          <p className="px-2 pb-1 pt-1.5 text-[11px] text-muted">Headline numbers</p>
          <div className="px-2 pb-2"><KpiDetailPicker /></div>
        </div>
      )}
    </div>
  );
}
