// The headline numbers. Every card has the same parts at the same heights, however much it says: its name, the number,
// how that compares with all rows, then its line and details, and its controls at the bottom.
import { KpiChange } from './KpiChange';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { brief as currentBrief, fieldTypes, narrowing, useApp } from '../app/store';
import { optionLabel } from '../core/brief';
import { dateCastSql, dateTextSql, truncSql } from '../core/dialect';
import { andWhere, checkFilter, filterColumn, filterCondition, filterWhere } from '../core/filter';
import { dataThrough, dateColumn } from '../core/freshness';
import { detailOf, knownDetail, KPI_DETAILS, latestChange, priorRange, settledKpis, stepDetail, trendFacts, trendOf, type KpiDetail, type KpiReading, type TrendPoint } from '../core/kpis';
import { readable } from '../core/number';
import { quoteIdent, type DomainPack, type Kpi } from '../core/pack';
import { clauseWords, kpiContext } from '../core/selectionWords';
import { predicateSql, query } from '../engine/duckdb';
import { kpiDetails } from '../llm/skills';
import { run } from '../tools';
import { dashboardFilter } from './Charts';
import { int, money, pct } from './format';
import { Icon } from './icons';
import { cx, Segmented, useDismiss } from './primitives';
import { Shimmer } from './Sketch';
import { SqlBlock } from './SqlBlock';
import { useWidth } from './width';

export const formatKpi = (v: unknown, f: Kpi['format']) => (v == null || !Number.isFinite(Number(v)) ? '–' : f === 'int' ? int(Number(v)) : f === 'money' ? money(Number(v)) : f === 'pct' ? pct(Number(v)) : readable(Number(v)));

/** The source of what a range filter being dragged narrows for now (ui/liveRange.ts). It is no selection: it has no words and nothing to clear. */
export const dragging = { dragging: true };
const clauses = (live: boolean) => dashboardFilter.clauses.filter((c) => c.predicate != null && (live || c.source !== dragging));
/** What is selected on the charts, as SQL. `live`: with what a dragged filter narrows for now, for the numbers to follow it. `keep`: only these clauses. */
export const selectedSql = (live = false, keep: (c: (typeof dashboardFilter.clauses)[number]) => boolean = () => true): string => {
  const parts = clauses(live).filter(keep).map((c) => c.predicate).filter((x) => x != null && (x as unknown) !== true && (x as unknown) !== '').map(predicateSql);
  return parts.map((x) => `(${x})`).join(' AND ');
};
const selectedWhere = (live = false): string => { const sql = selectedSql(live); return sql && `WHERE ${sql}`; };
/** Each part of the selection in words: the column it narrows and what was picked. */
export const selectionWords = () => clauses(false).map((c) => clauseWords(String(c.predicate), c.value));

export interface Picked { rows: number; all: number; words: string; /** The same as SQL. */ where: string }

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Each number by month, along the first date the Brief uses. Nothing when the data has no dates. */
function useMonths(on: boolean, version: number, kpis: Kpi[], view: string) {
  const brief = useApp((s) => s.history.present.brief), profile = useApp((s) => s.profile);
  const column = on ? dateColumn(brief, profile) : null;
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const key = JSON.stringify(kpis);
  useEffect(() => {
    if (!column) { setRows([]); return; }
    let alive = true;
    const read = async () => {
      const month = truncSql('month', dateCastSql(quoteIdent(column))), where = selectedWhere(true);
      const r = await query(`SELECT ${dateTextSql(month, '%Y-%m')} AS m, ${kpis.map((k, i) => `${k.sql} AS k${i}`).join(', ')} FROM "${view}" ${where ? `${where} AND` : 'WHERE'} ${quoteIdent(column)} IS NOT NULL GROUP BY 1 ORDER BY 1`, 'KPIs by month');
      if (alive) setRows(r);
    };
    const go = () => void read().catch(() => { if (alive) setRows([]); });
    go();
    dashboardFilter.addEventListener('value', go);
    return () => { alive = false; dashboardFilter.removeEventListener('value', go); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [column, version, key, view]);
  return { rows, asOf: column ? String(profile?.columns.find((c) => c.name === column)?.max ?? '') || null : null };
}

/**
 * Under a filter on the date, each number over the period of the same length just before it, with every other filter
 * the same. Nothing while a chart is zoomed, or when the data doesn't reach back that far.
 */
function usePrior(kpis: Kpi[], all: string, version: number) {
  const brief = useApp((s) => s.history.present.brief), profile = useApp((s) => s.profile);
  const filters = useApp((s) => s.history.present.layout.filters);
  const column = dateColumn(brief, profile), info = column ? profile?.columns.find((c) => c.name === column) : undefined;
  const fields = fieldTypes();
  const on = filters?.find((f) => { try { return filterColumn(f, brief) === column && f.min !== undefined; } catch { return false; } });
  // The definitions can leave the newest rows out, such as a month that isn't over: the period ends where the rows do.
  const [end, setEnd] = useState<string | null>(null);
  const dated = on ? column : null;
  useEffect(() => {
    if (!dated) return;
    let alive = true;
    void query(`SELECT ${dateTextSql(`max(${dateCastSql(quoteIdent(dated))})`, '%Y-%m-%d')} AS d FROM "${all}"`, 'KPIs (last day)').then(([r]) => { if (alive) setEnd(String(r.d ?? '')); }, () => {});
    return () => { alive = false; };
  }, [dated, all, version]);
  const range = on && info && end ? priorRange(on, String(info.min ?? ''), end, column ? fields[column]?.grain === 'month' : false) : null;
  // Zooms add to what the filters keep: then the two periods wouldn't be over the same rows.
  // A filter that no longer fits the data narrows nothing anywhere else, so it doesn't here either.
  const fit = (filters ?? []).filter((f) => { try { checkFilter(f, { brief, fields }); return true; } catch { return false; } });
  const zoomed = range ? narrowing().where !== filterWhere(fit, { brief, fields }) : false;
  const where = range && column && !zoomed ? andWhere(filterWhere(fit.filter((f) => f !== on), { brief, fields }), filterCondition({ field: column, ...range }, { brief, fields })) : '';
  const [got, setGot] = useState<{ where: string; row: Record<string, unknown> } | null>(null);
  const key = JSON.stringify(kpis);
  useEffect(() => {
    if (!where) return;
    let alive = true;
    void query(`SELECT ${kpis.map((k, i) => `${k.sql} AS k${i}`).join(', ')}, count(*) AS n FROM "${all}" ${where}`, 'KPIs (period before)').then((r) => { if (alive) setGot({ where, row: r[0] }); }, () => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [where, key, version, all]);
  return where && got?.where === where && Number(got.row.n) > 0 ? { row: got.row, range: range! } : null;
}

/** What a model chose, asked once per data and set of numbers. */
const chosen = new Map<string, Promise<Record<string, KpiDetail>>>();
function useModelDetails(pack: DomainPack, kpis: Kpi[], ask: boolean): Record<string, KpiDetail> | null {
  const status = useApp((s) => s.llmStatus), llm = useApp((s) => s.llm), print = useApp((s) => s.profile?.fingerprint);
  const [got, setGot] = useState<{ key: string; details: Record<string, KpiDetail> } | null>(null);
  const key = `${print} ${llm.model} ${kpis.map((k) => k.id).join()}`;
  useEffect(() => {
    if (!ask || status !== 'ok' || !print || !kpis.length) return;
    let alive = true;
    const asked = chosen.get(key) ?? kpiDetails(llm, pack, currentBrief());
    chosen.set(key, asked);
    asked.then((details) => { if (alive) setGot({ key, details }); }, () => { chosen.delete(key); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, status, ask]);
  return got?.key === key ? got.details : null;
}

export function Kpis({ version, pack, kpis, view, reading, lead, tail, filters, onPick, onRows }: { /** Explore: the filters in force, to take off one by one. They take the place of their words. */ filters?: ReactNode; tail?: ReactNode; /** What starts the line under the numbers: Explore's filters, while they are folded. */ lead?: ReactNode; version: number; pack: DomainPack; kpis: Kpi[]; view: string; /** Brief: larger, and its help has no SQL. */ reading: boolean; /** What is selected on the charts, for the page to say in words. */ onPick: (p: Picked | null) => void; onRows: (n: number | null) => void }) {
  const brief = useApp((s) => s.history.present.brief);
  const choices = useApp((s) => s.history.present.layout.kpis);
  const profile = useApp((s) => s.profile);
  const model = useModelDetails(pack, kpis, !choices?.all);
  const details = kpis.map((k) => detailOf(k.id, choices, model));
  const months = useMonths(kpis.length > 0, version, kpis, view);
  /** Every row the Brief keeps: what a filtered number is compared with. */
  const [base, setBase] = useState<Record<string, unknown> | null>(null);
  /** The rows the saved filters and zooms keep, read with the words for them at the time: the two change together. */
  const [got, setGot] = useState<KpiReading<Record<string, unknown>> | null>(null);
  /**
   * The rows selected on a chart, of those. With no words, only a filter being dragged narrows them; `gone`: let go of,
   * kept until the filter it became is read, so the numbers don't jump back to all rows in between.
   */
  const [picked, setPicked] = useState<{ view: string; row: Record<string, unknown>; words: string; gone?: true } | null>(null);
  const key = JSON.stringify(kpis);
  const prior = usePrior(kpis, pack.viewName, version);
  const select = [...kpis.map((k, i) => `${k.sql} AS k${i}`), 'count(*) AS n'].join(', ');
  useEffect(() => {
    let alive = true;
    const filtered = view !== pack.viewName, words = filtered ? narrowing().says : [];
    const keep = (row: Record<string, unknown>) => setGot({ view, key, row, says: words });
    void query(`SELECT ${select} FROM "${pack.viewName}"`, 'KPIs').then((r) => { if (alive) { setBase(r[0]); if (!filtered) keep(r[0]); } }, () => { if (alive && !filtered) keep({}); });
    if (filtered) void query(`SELECT ${select} FROM "${view}"`, 'KPIs (filtered)').then((r) => { if (alive) keep(r[0]); }, () => { if (alive) keep({}); }); // Unread: a dash, not a shimmer that never ends.
    let last = 0;
    const read = async () => {
      const where = selectedWhere(true), at = ++last;
      useApp.setState({ filterActive: !!selectedSql() });
      if (!where) { setPicked((p) => (p && !p.words ? { ...p, gone: true } : null)); return; }
      const [row] = await query(`SELECT ${select} FROM "${view}" ${where}`, 'KPIs (selected)');
      // A quick drag asks many times: only the latest answer counts.
      if (alive && at === last) setPicked({ view, row, words: selectionWords().join(' · ') });
    };
    const onChange = () => void read().catch(() => {});
    onChange();
    dashboardFilter.addEventListener('value', onChange);
    return () => { alive = false; dashboardFilter.removeEventListener('value', onChange); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, key, view]);

  const settled = settledKpis(got, { view, key }, pack.viewName);
  const shown = settled.row, filtered = settled.filtered;
  // A selection read from another view than the numbers shown waits for them. What a drag narrowed stays until its filter is read.
  const sel = !picked ? null : !picked.words ? (picked.gone && !settled.pending ? null : picked) : picked.view === got?.view ? picked : null;
  const now = sel?.row ?? shown;
  const n = (r: Record<string, unknown> | null, k: string) => (r?.[k] == null ? null : Number(r[k]));
  const rows = n(now, 'n'), kept = n(shown, 'n'), all = n(base, 'n');
  useEffect(() => {
    onRows(kept);
    // A filter being dragged narrows the numbers, but selects nothing.
    onPick(sel?.words && rows != null && kept ? { rows, all: kept, words: sel.words, where: selectedWhere() } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, rows, kept]);

  const matures = useMemo(() => new Map(pack.measures(brief).flatMap((m) => (m.matures ? [[m.sql, m.matures] as const] : []))), [pack, brief]);
  const narrowed = filtered || !!sel;
  const says = [...settled.says, ...(sel?.words ? [sel.words] : [])], said = filters ? says.slice(settled.says.length) : says;
  const through = dataThrough(brief, profile);
  const scope = rows == null || all == null ? '' : narrowed ? `${int(rows)} of ${int(all)} rows` : `All ${int(all)} rows`;
  // By the room there is, not the window: the inspector or the answers beside it take some. A number is never cut short.
  const [ref, width] = useWidth<HTMLElement>();
  const across = Math.max(1, Math.min(4, kpis.length)), room = (width - 12 * (across - 1)) / across;
  const columns = across > 2 && room < (reading ? 210 : 160) ? 2 : across;
  return (
    <section ref={ref} aria-label="Headline numbers" aria-busy={settled.pending && !!now} data-pending={settled.pending && !!now ? '' : undefined}>
      <div className={cx('grid items-stretch gap-3 transition-opacity duration-150', settled.pending && now && 'opacity-60')} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {kpis.map((k, i) => {
          const mat = matures.get(k.sql);
          const points = trendOf(months.rows.map((r) => ({ month: String(r.m), value: r[`k${i}`] })), months.asOf, mat?.after);
          return (
            <KpiCard
              key={k.id} kpi={k} detail={details[i]} points={points} reading={reading} tight={room < 260 && columns === across || columns < across && width < 540} ready={!!now} right={i % columns >= columns / 2}
              value={now?.[`k${i}`]} base={narrowed ? base?.[`k${i}`] : undefined} narrowed={narrowed} before={prior && !sel ? { value: prior.row[`k${i}`], ...prior.range } : undefined} caveat={mat?.note} after={mat?.after}
              scope={[scope, ...says].filter(Boolean).join(' · ')} through={through} from={pack.viewName}
            />
          );
        })}
      </div>
      {/* As high with the filters on it as without, so the charts stay put when they fold. */}
      <div className={cx('mt-2 flex items-center gap-3', !reading && 'min-h-7')}>
        {lead}
        <p className={cx('min-h-4 truncate text-[12px] leading-4 text-muted transition-opacity duration-150', filters ? 'shrink-0 max-sm:max-w-[60%]' : 'min-w-0', settled.pending && now && 'opacity-60')} title={says.join(' · ') || undefined}>{scope && <><span className="tabular-nums">{scope}</span>{said.length > 0 && ` · ${said.join(' · ')}`}{narrowed && !filters && ' · compared with all rows'}</>}</p>
        {filters}
        {tail}
      </div>
    </section>
  );
}

interface CardProps {
  kpi: Kpi; detail: ReturnType<typeof detailOf>; points: TrendPoint[]; reading: boolean; /** In Explore: too narrow for the comparison beside the number, so it has a line under it. */ tight: boolean; ready: boolean; /** Near the right edge, so its help opens leftwards. */ right: boolean;
  value: unknown; /** The number over all rows, while it is narrowed. */ base: unknown; narrowed: boolean; /** The same number over the period before the date filter's. */ before?: { value: unknown; min: string; max: string }; caveat?: string; after?: number;
  scope: string; through: string | null; from: string;
}

function KpiCard({ kpi: k, detail, points, reading, tight, ready, value, base, narrowed, before, ...help }: CardProps) {
  const context = narrowed ? kpiContext(k.sql, value == null ? null : Number(value), base == null ? null : Number(base)) : null;
  const line = points.filter((p) => !p.open).length >= 2 && points.length >= 3;
  const facts = detail.as === 'detailed' ? trendFacts(points) : null;
  const open = points.filter((p) => p.open).length;
  const less = stepDetail(detail.as, -1), more = stepDetail(detail.as, 1);
  const set = (to: KpiDetail | 'auto') => void run('layout.kpis', { kpi: k.id, detail: to });
  const step = 'flex h-5 w-5 cursor-pointer items-center justify-center rounded text-[14px] leading-none text-ink-2 hover:bg-wash hover:text-ink disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent';
  // What it is compared with: the period before a date filter, else all rows under any other filter, else the month before.
  const moved = (change: number, against: string, same: string) => (Math.abs(change) < 1e-9 ? <span data-change="none">No change vs {same}</span>
    : <KpiChange change={change} amount={k.format === 'pct' ? `${Math.abs(change).toFixed(2)} pts` : formatKpi(Math.abs(change), k.format)} base={against} />);
  const latest = narrowed ? null : latestChange(points);
  const compared = !ready ? null
    : before && value != null && before.value != null ? <span data-compared="period" title={`Compared with ${before.min} to ${before.max}`}>{moved(Number(value) - Number(before.value), `${formatKpi(before.value, k.format)} period before`, 'the period before')}</span>
      : context ? <span data-compared="all">{'share' in context ? `${pct(context.share, 1)} of ${formatKpi(base, k.format)}` : moved(context.change, formatKpi(base, k.format), 'all rows')}</span>
        : latest ? <span data-compared="month" title={`${monthName(latest.last.month)}: ${formatKpi(latest.last.value, k.format)}. ${monthName(latest.before.month)}: ${formatKpi(latest.before.value, k.format)}.`}>{monthName(latest.last.month)} {moved(latest.change, monthName(latest.before.month), monthName(latest.before.month))}</span>
          : narrowed ? <span className="text-muted">Nothing to compare with</span> : null;
  const steps = (
    <span className="kpi-steps flex shrink-0 items-center gap-0.5">
      {detail.by === 'person' && <button className="mr-1 h-5 cursor-pointer whitespace-nowrap rounded px-1 text-[11px] text-ink-2 hover:bg-wash hover:text-ink" title="Let the model choose how much this says" onClick={() => set('auto')}>Reset to AI</button>}
      <button className={step} disabled={!less} aria-label={`Show less for ${k.label}`} title="Show less" onClick={() => less && set(less)}>−</button>
      <button className={step} disabled={!more} aria-label={`Show more for ${k.label}`} title="Show more" onClick={() => more && set(more)}>+</button>
    </span>
  );
  // Explore: the numbers are a strip over the charts. What Brief writes out is on hover here, and a filter changes no height.
  if (!reading) return (
    <div role="group" aria-label={k.label} data-kpi={k.id} data-detail={detail.as} className="kpi kpi-slim group/kpi relative flex h-full min-w-0 flex-col">
      <div className="flex h-5 items-center gap-1 text-[12px] text-muted"><span className="truncate" title={k.label}>{k.label}</span><KpiHelp kpi={k} reading={reading} {...help} /></div>
      <div className={cx('flex items-center gap-3', tight ? 'h-7' : 'h-9')}>
        <div data-value className="shrink-0 text-[22px] font-semibold leading-7 tabular-nums tracking-[-0.02em]" title={ready ? String(value ?? '') : undefined}>{ready ? formatKpi(value, k.format) : <Shimmer className="w-20" />}</div>
        <div className="flex min-w-0 flex-1 flex-col items-end">
          {line && !facts && <div className="w-full max-w-36" title={`By month since ${monthName(points[0].month)}${open ? '. Dashed: too new to judge' : ''}`}><Trend points={points} label={`${k.label} by month`} height={18} /></div>}
          {!tight && compared && <div className="max-w-full truncate text-[11px] leading-4 tabular-nums text-ink-2">{compared}</div>}
        </div>
      </div>
      {tight && <div className="h-4 truncate text-[11px] leading-4 tabular-nums text-ink-2">{compared}</div>}
      {facts && <Trend points={points} label={`${k.label} by month`} height={40} />}
      {facts && <Facts facts={facts} format={k.format} />}
      {steps}
    </div>
  );
  return (
    <div role="group" aria-label={k.label} data-kpi={k.id} data-detail={detail.as} className="kpi group/kpi relative flex h-full min-w-0 flex-col">
      <div className="flex h-5 items-center gap-1 text-[12px] text-muted"><span className="truncate" title={k.label}>{k.label}</span><KpiHelp kpi={k} reading={reading} {...help} /></div>
      <div data-value className={cx('mt-1 truncate font-semibold tabular-nums tracking-[-0.02em]', reading ? 'h-11 text-[34px] leading-11' : 'h-9 text-[28px] leading-9')} title={ready ? String(value ?? '') : undefined}>{ready ? formatKpi(value, k.format) : <Shimmer className="w-24" />}</div>
      <div className="mt-0.5 h-4 truncate text-[12px] leading-4 tabular-nums text-ink-2">
        {compared ?? (ready && <span className="text-muted">All rows</span>)}
      </div>
      {line && <Trend points={points} label={`${k.label} by month`} height={detail.as === 'detailed' ? 48 : 28} className="mt-2" />}
      {facts && <Facts facts={facts} format={k.format} />}
      <div className="mt-auto flex h-7 items-end justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] leading-5 text-muted" title={open ? `The last ${open === 1 ? 'month is' : `${open} months are`} dashed: too new to judge.` : undefined}>{line && (open ? 'Dashed: too new to judge' : `By month since ${monthName(points[0].month)}`)}</span>
        {steps}
      </div>
    </div>
  );
}

/** The highest, lowest and latest month. */
function Facts({ facts, format }: { facts: NonNullable<ReturnType<typeof trendFacts>>; format: Kpi['format'] }) {
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr_auto] gap-x-2 gap-y-0.5 text-[12px] tabular-nums">
      {([['Highest', facts.high], ['Lowest', facts.low], ['Latest', facts.last]] as const).map(([name, p]) => <div key={name} className="contents"><dt className="text-muted">{name}</dt><dd className="truncate text-muted">{monthName(p.month)}</dd><dd className="text-right">{formatKpi(p.value, format)}</dd></div>)}
    </dl>
  );
}

/** Where a number has been heading. Its shape only; months too new to judge are dashed. */
function Trend({ points, label, height: h, className }: { points: TrendPoint[]; label: string; height: number; className?: string }) {
  const values = points.map((p) => p.value), lo = Math.min(...values), hi = Math.max(...values);
  const at = points.map((p, i) => `${((i / (points.length - 1)) * 100).toFixed(2)},${(hi === lo ? h / 2 : h - 2 - ((p.value - lo) / (hi - lo)) * (h - 4)).toFixed(2)}`);
  const open = points.findIndex((p) => p.open), solid = open < 0 ? at : at.slice(0, open), dashed = open < 0 ? [] : at.slice(Math.max(0, open - 1));
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' } as const;
  return (
    <svg role="img" aria-label={dashed.length ? `${label}. Its dashed end is too new to judge` : label} viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" className={cx('block w-full shrink-0 text-ink-2', className)} style={{ height: h }}>
      <title>{label}</title>
      {solid.length > 1 && <polyline points={solid.join(' ')} {...line} />}
      {dashed.length > 1 && <polyline data-open points={dashed.join(' ')} {...line} strokeLinecap="butt" strokeDasharray="3 3" />}
    </svg>
  );
}

/** Everything to know before repeating a number to someone, always in the same order. */
function KpiHelp({ kpi: k, reading, right, caveat, after, scope, through, from }: Pick<CardProps, 'kpi' | 'reading' | 'right' | 'caveat' | 'after' | 'scope' | 'through' | 'from'>) {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  const brief = useApp((s) => s.history.present.brief);
  const uses = k.uses.flatMap((id) => (brief.fields[id] ? [brief.fields[id]] : []));
  const assumed = uses.filter((f) => f.status !== 'confirmed');
  const where = open ? andWhere(narrowing().where, selectedSql()) : '';
  const rows: [string, React.ReactNode][] = [
    ['Means', k.means],
    ['Formula', k.formula],
    ['Grain', `${k.grain}, all of them together. Its line is by month.`],
    ['Scope', <>{scope}{through && `. Data through ${through}`}</>],
    ['Caveat', caveat ? `${caveat}${after ? ` The last ${after} months are dashed: too new to judge.` : ''}` : 'None known.'],
    ['Status', <><span className="font-medium text-warn">Draft — not verified</span>{uses.length > 0 && (assumed.length ? ` · ${assumed.length} of its ${uses.length} definitions assumed` : ' · every definition confirmed')}{uses.map((f) => <span key={f.id} className="mt-0.5 block text-ink-2">{f.label}: {optionLabel(f)} <span className={f.status === 'confirmed' ? 'text-good' : 'text-warn'}>({f.status})</span></span>)}</>],
  ];
  return (
    <span ref={box} className="shrink-0">
      <button type="button" aria-expanded={open} aria-label={`About ${k.label}`} title="What this number means" onClick={() => setOpen(!open)} className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full border border-edge text-[10px] font-medium leading-none text-muted hover:border-ink hover:text-ink">?</button>
      {open && (
        <span role="note" aria-label={`About ${k.label}`} className={cx('menu absolute top-9 z-40 block max-h-[30rem] w-80 max-w-[calc(100vw-48px)] cursor-default overflow-y-auto p-4 text-left text-[12px] leading-[1.45]', right ? 'right-0' : 'left-0')}>
          <span className="mb-2 block text-[13px] font-semibold text-ink">{k.label}</span>
          <span className="grid grid-cols-[60px_1fr] gap-x-3 gap-y-2">{rows.map(([name, text]) => <span key={name} className="contents"><span className="text-muted">{name}</span><span className="text-ink">{text}</span></span>)}</span>
          {!reading && <span className="mt-3 block"><SqlBlock sql={`SELECT ${k.sql} AS ${quoteIdent(k.label)} FROM ${quoteIdent(from)} ${where}`} /></span>}
        </span>
      )}
    </span>
  );
}

/** How much all of them say. Auto leaves it to the model. */
export function KpiDetailPicker() {
  const choices = useApp((s) => s.history.present.layout.kpis);
  return <Segmented<KpiDetail | 'auto'> label="How much the headline numbers say" value={choices?.all ? knownDetail(choices.all) : 'auto'} onChange={(detail) => void run('layout.kpis', { detail })} options={[{ id: 'auto', label: 'Auto (AI)', title: 'The model chooses how much each number says' }, ...KPI_DETAILS.map((d) => ({ id: d.id, label: d.label, title: d.about }))]} />;
}
