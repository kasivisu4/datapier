// The Spec panel: a chart's Mosaic spec on the left, the chart it draws on the right, redrawn as you type.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Coordinator } from '@uwdata/mosaic-core';
import { astToDOM, parseSpec } from '@uwdata/mosaic-spec';
import { dressAxes } from '../spec/dress';
import { createAPIContext } from '@uwdata/vgplot';
import { readableTables, sqlBehind, tiles as currentTiles, tileSpec, useApp, usePack, useTiles, viewFor } from '../app/store';
import { chartCodegen, errorText, guardedConnector } from '../engine/duckdb';
import { buildSpec } from '../spec/buildSpec';
import { chartYaml, problemIn, readChartYaml } from '../spec/chartYaml';
import type { ChartSpec } from '../core/chartSpec';
import { run } from '../tools';
import { lineNaming, readSpec, type SpecProblem } from '../spec/readSpec';
import { specYaml } from '../spec/specYaml';
import { useChartInputs } from './Dashboard';
import { finishPlot, type SmoothPlot } from './smooth';
import { SqlBlock } from './SqlBlock';
import { useWidth } from './width';
import { Button, cx, Tag } from './primitives';
import { YamlEditor } from './YamlEditor';

const ALL = 'all';
/** Edits last while the app is open, per file and chart, so looking at another tab doesn't lose them. */
const drafts = new Map<string, string>();

/**
 * A chart's own spec as text, from its ⋯ menu: change it and apply, and the chart is what it says. The Mosaic
 * spec DataPier makes from it is one click away, to copy, export or try things in.
 */
export function ChartSpecPanel({ tile, spec }: { tile: string; spec: ChartSpec }) {
  const own = chartYaml(spec);
  const [text, setText] = useState(own);
  const [problem, setProblem] = useState<SpecProblem | null>(null);
  const [mosaic, setMosaic] = useState(false);
  // The chart was changed on another tab, or undone: the text follows.
  useEffect(() => { setText(own); setProblem(null); }, [own]);
  const applied = useRef(0);
  const apply = async () => {
    const at = ++applied.current;
    const read = readChartYaml(text, spec);
    if (!read.ok) return setProblem(read.problem);
    const r = await run('chart.update', { tile, spec: read.patch });
    // Applied again while this one was being drawn: what that one found is what to show.
    if (at !== applied.current) return;
    setProblem(r.ok ? null : problemIn(text, r.error));
    // Written the usual way, unless it was changed again in the meantime.
    if (r.ok) setText((now) => (now === text ? chartYaml(tileSpec(currentTiles().find((t) => t.id === tile)!)) : now));
  };
  const drawn = spec.mark !== 'table' && spec.mark !== 'number';
  const edited = text !== own;
  return (
    <div className="space-y-3">
      {drawn && (
        <div role="radiogroup" aria-label="Which spec" className="inline-flex rounded-lg border border-line p-0.5">
          {[false, true].map((m) => <button key={String(m)} role="radio" aria-checked={mosaic === m} onClick={() => setMosaic(m)} className={cx('cursor-pointer rounded-md px-2.5 py-1 font-medium', mosaic === m ? 'bg-ink text-on-ink' : 'text-ink-2 hover:text-ink')}>{m ? 'Mosaic' : 'Chart'}</button>)}
        </div>
      )}
      {mosaic && drawn ? <SpecPanel tile={tile} /> : (
        <div onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); void apply(); } }} className="space-y-3">
          <div className="@container"><div className="grid items-start gap-3 @xl:grid-cols-2">
            <div className="h-80 min-w-0 overflow-hidden rounded-lg border border-line bg-panel"><YamlEditor label="Chart spec" text={text} onChange={setText} problem={problem} /></div>
            <CompiledSql tile={tile} stale={edited} />
          </div></div>
          {problem && <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-bad">{problem.line ? <b>Line {problem.line}: </b> : null}{problem.message}</p>}
          <div className="flex items-center gap-2">
            <Button variant="primary" disabled={!edited} onClick={() => void apply()}>Apply</Button>
            {edited && <Button variant="ghost" onClick={() => { setText(own); setProblem(null); }}>Reset text</Button>}
            <a className="ml-auto text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" href={`${import.meta.env.BASE_URL}docs/guide/specs`} target="_blank" rel="noreferrer">What can go here</a>
          </div>
        </div>
      )}
    </div>
  );
}

/** The SQL DataPier writes from a chart's spec, to read beside it. `stale`: the text beside it was changed, and not applied yet. */
function CompiledSql({ tile, stale = false }: { tile: string; stale?: boolean }) {
  const t = useTiles().find((x) => x.id === tile);
  useApp((s) => s.views);
  const sql = t && sqlBehind(t);
  if (!sql) return null;
  return (
    <section data-compiled aria-label="SQL written from this spec" className="min-w-0 space-y-1.5">
      <SqlBlock sql={sql} />
      <p className="text-[11px] text-muted">{stale ? 'Apply the change to see its SQL.' : 'DataPier writes this from the spec and the definitions in the Brief.'}</p>
    </section>
  );
}

/** `tile`: only that chart's spec, for its own dialog. */
export function SpecPanel({ tile }: { tile?: string }) {
  const brief = useApp((s) => s.history.present.brief);
  const file = useApp((s) => s.profile?.fingerprint);
  const tiles = useTiles();
  const pack = usePack();
  const { drawFacts, fields, views } = useChartInputs();
  const [picked, setPicked] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const [problem, setProblem] = useState<SpecProblem | null>(null);
  const [copied, setCopied] = useState(false);

  const { sources, tables } = useMemo(() => {
    const { spec, charts, cells } = buildSpec(pack, brief, tiles, 900, drawFacts, fields, viewFor);
    const byId = new Map(charts.filter((c) => !c.query).map((c) => [c.id, c]));
    const drawn = cells.flatMap((c) => byId.get(c.id) ?? []);
    return {
      sources: [
        ...drawn.map((c) => ({ id: c.id, title: c.title, yaml: specYaml(c.spec, [c.title]) })),
        ...(drawn.length > 1 ? [{ id: ALL, title: 'Whole dashboard', yaml: specYaml(spec, drawn.map((c) => c.title)) }] : []),
      ],
      tables: [...new Set([...readableTables(), viewFor(), ...drawn.map((c) => viewFor(c.id))])].filter(Boolean),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack, brief, tiles, drawFacts, fields, views]);

  const source = sources.find((s) => s.id === (tile ?? picked)) ?? sources[0];
  if (!source) return <p className="text-xs text-muted">No charts to show. Add or unhide one on the dashboard.</p>;
  const key = `${file}:${source.id}`;
  const text = drafts.get(key) ?? source.yaml;
  const edited = text !== source.yaml;
  // One chart's own is already on the dashboard: a second one shows up only for an edited text.
  const draws = !tile || edited;
  const edit = (t: string) => {
    if (t === source.yaml) drafts.delete(key);
    else drafts.set(key, t);
    redraw((n) => n + 1);
  };
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const download = (body: string, type: string, extension: string) => {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const name = source.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'chart';
    Object.assign(document.createElement('a'), { href: url, download: `${name}.mosaic.${extension}` }).click();
    URL.revokeObjectURL(url);
  };
  const exportJson = () => {
    const r = readSpec(text);
    if (r.ok) download(JSON.stringify(r.spec, null, 2), 'application/json', 'json');
  };

  return (
    <div className="@container space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {!tile && <select aria-label="Chart to edit" value={source.id} onChange={(e) => setPicked(e.target.value)} className="h-7 max-w-64 cursor-pointer rounded-md border border-line bg-panel px-1.5 font-medium">
          {sources.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>}
        <a className="text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink" href="https://idl.uw.edu/mosaic/spec/" target="_blank" rel="noreferrer">Mosaic spec</a>
        {edited && <><Tag tone="warn">Edited</Tag><Button size="sm" variant="ghost" onClick={() => edit(source.yaml)}>Reset</Button></>}
        <div className="ml-auto flex gap-1.5">
          <Button size="sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</Button>
          <Button size="sm" onClick={() => download(text, 'application/yaml', 'yaml')}>Export YAML</Button>
          <Button size="sm" onClick={exportJson} disabled={!readSpec(text).ok}>Export JSON</Button>
        </div>
      </div>
      <div className="grid overflow-hidden card @2xl:h-[max(26rem,calc(100vh-15.5rem))] @2xl:grid-cols-2">
        <section aria-label="Spec" className="flex h-96 min-h-0 min-w-0 flex-col border-b border-line @2xl:h-auto @2xl:border-b-0 @2xl:border-r">
          <PaneTitle>Spec</PaneTitle>
          <div className="min-h-0 flex-1"><YamlEditor key={key} text={text} onChange={edit} problem={problem} label={`Spec of ${source.title}`} /></div>
        </section>
        {draws && <section aria-label="Chart" className="flex min-h-80 min-w-0 flex-col @2xl:min-h-0">
          <PaneTitle>Chart</PaneTitle>
          <SpecChart key={key} text={text} tables={tables} problem={problem} onProblem={setProblem} />
        </section>}
      </div>
      {!tile && source.id !== ALL && <CompiledSql tile={source.id} />}
      <p className="text-[11px] text-muted">{tile ? 'A place to try things: an edit draws its own chart under the text, and leaves this one as it is.' : 'A place to try things: edits change only the chart here, not the dashboard or the Brief, so an edited chart is no longer covered by the Brief.'}</p>
    </div>
  );
}

const PaneTitle = ({ children }: { children: string }) => <h3 className="shrink-0 border-b border-line bg-faint px-3 py-1.5 text-[11px] font-medium text-muted">{children}</h3>;

/** Draws the text a moment after it stops changing. While there is a mistake, the last good chart stays. */
function SpecChart({ text, tables, problem, onProblem }: { text: string; tables: string[]; problem: SpecProblem | null; onProblem: (p: SpecProblem | null) => void }) {
  const version = useApp((s) => s.viewVersion);
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<{ close: () => void } | null>(null);
  const first = useRef(true);
  const [busy, setBusy] = useState(true);
  // A chart wider than the pane is shrunk to fit, never cut off.
  const [pane, room] = useWidth<HTMLDivElement>();
  const [natural, setNatural] = useState(0);
  const zoom = natural > room ? room / natural : 1;
  const allowed = tables.join('\n');

  useEffect(() => {
    let current = true;
    const t = setTimeout(async () => {
      first.current = false;
      setBusy(true);
      const read = readSpec(text);
      const result = read.ok ? await draw(read.spec, allowed.split('\n')) : read;
      if (!result.ok) result.problem.line ??= lineNaming(text, result.problem.message);
      if (!current) { if (result.ok) result.close(); return; }
      setBusy(false);
      onProblem(result.ok ? null : result.problem);
      if (!result.ok) return;
      shown.current?.close();
      shown.current = result;
      box.current?.replaceChildren(result.element);
      setNatural(box.current?.offsetWidth ?? 0);
    }, first.current ? 0 : 350);
    return () => { current = false; clearTimeout(t); };
  }, [text, allowed, version, onProblem]);
  useEffect(() => () => { shown.current?.close(); onProblem(null); }, [onProblem]);

  return (
    <>
      <div className={cx('mosaic-chart min-h-0 flex-1 overflow-auto p-4 transition-opacity', problem && 'opacity-40')} aria-busy={busy}><div ref={pane}><div ref={box} className="w-max" style={{ zoom }} /></div></div>
      <div role="status" className={cx('max-h-32 shrink-0 overflow-auto border-t border-line px-3 py-1.5 text-[11px]', problem ? 'bg-bad-soft text-bad' : 'text-muted')}>
        {zoom < 1 && !problem && <span className="float-right tabular-nums">Shown at {Math.round(zoom * 100)}%</span>}
        {problem ? <>{problem.line ? <b>Line {problem.line}: </b> : null}{problem.message}</> : busy ? 'Drawing…' : 'No problems'}
      </div>
    </>
  );
}

type Drawn = { ok: true; element: HTMLElement; close: () => void } | { ok: false; problem: SpecProblem };

/**
 * Draws a spec apart from the dashboard: its own selections, and its own connection, which lets through only
 * queries that read the loaded data. Waits for the queries, so a mistake in the SQL is reported too.
 */
async function draw(spec: Record<string, unknown>, tables: string[]): Promise<Drawn> {
  let failed: string | null = null;
  // Pre-aggregation would create tables, which this connection refuses.
  const coordinator = new Coordinator(guardedConnector(tables, (message) => { failed ??= message; }), { logger: null, preagg: { enabled: false }, ...chartCodegen() });
  const close = () => coordinator.clear();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { element } = await astToDOM(parseSpec(spec as never), { api: createAPIContext({ coordinator }) as any });
    dressAxes(element);
    const plots = [element as HTMLElement, ...element.querySelectorAll<HTMLElement>('.plot')].filter((e) => e.classList.contains('plot'));
    const until = Date.now() + 10_000;
    while (!failed && Date.now() < until && plots.some((p) => !p.querySelector('svg'))) await new Promise((r) => setTimeout(r, 30));
    if (!failed && plots.some((p) => !p.querySelector('svg'))) failed = 'The chart could not be drawn. Check the mark and its settings.';
    if (!failed) {
      for (const p of plots) finishPlot((p as unknown as { value: SmoothPlot }).value);
      return { ok: true, element: element as HTMLElement, close };
    }
  } catch (e) {
    failed ??= errorText(e);
  }
  close();
  return { ok: false, problem: { message: failed } };
}
