import { useEffect, useMemo, useRef, useState } from 'react';
import { removePin, skipAll, useApp, usePack, type Pin } from '../app/store';
import { buildSpec } from '../spec/buildSpec';
import type { DomainPack, Kpi } from '../core/pack';
import { query } from '../engine/duckdb';
import { AutoChart, dashboardFilter, MosaicChart } from './Charts';
import { Button, Card, CheckBadge, Tag } from './primitives';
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
  const brief = useApp((s) => s.brief.present);
  const built = useApp((s) => s.built);
  const version = useApp((s) => s.viewVersion);
  const checks = useApp((s) => s.checks);
  const pins = useApp((s) => s.pins);
  const filterActive = useApp((s) => s.filterActive);
  const pack = usePack();
  const [ref, width] = useWidth<HTMLDivElement>();
  // Round the width so small resizes don't redraw every chart.
  const w = Math.floor(width / 40) * 40;
  const { charts } = useMemo(() => buildSpec(pack, brief, w), [pack, brief, w]);
  const kpis = useMemo(() => pack.kpis(brief), [pack, brief]);

  if (!built) {
    return (
      <div className="mx-auto mt-16 max-w-md text-center text-ink-2">
        <p className="font-medium text-ink">The dashboard is built once the Brief is settled enough.</p>
        <p className="mt-1 text-xs">Answer the questions on the right, or skip them and build on the assumptions. Skipped assumptions stay marked.</p>
        <Button className="mt-4" onClick={() => void skipAll()}>Build with assumptions</Button>
      </div>
    );
  }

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
        {filterActive && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => dashboardFilter.reset()}>Clear filter ✕</Button>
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
        {charts.map((c) => {
          const unsettled = c.uses.filter((u) => brief.fields[u] && brief.fields[u].status !== 'confirmed');
          return (
            <Card key={c.id} title={c.title} right={unsettled.length ? <Tag tone="warn">{unsettled.length} assumed</Tag> : c.uses.length ? <Tag tone="accent">Confirmed</Tag> : null}>
              <MosaicChart spec={c.spec} version={version} />
            </Card>
          );
        })}
      </div>

      {pins.length > 0 && (
        <>
          <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted">Pinned</h3>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">{pins.map((p) => <PinTile key={p.id} pin={p} filterActive={filterActive} />)}</div>
        </>
      )}
      <p className="text-[11px] text-muted">Drag across the monthly chart or the histogram, or click bars, to cross-filter. Filtering runs as SQL in DuckDB.</p>
    </div>
  );
}

function PinTile({ pin, filterActive }: { pin: Pin; filterActive: boolean }) {
  const sqlTile = pin.kind === 'sql';
  return (
    <Card
      tone={sqlTile ? 'dashed' : undefined}
      title={pin.title}
      right={
        <>
          {sqlTile ? <CheckBadge status="nobrief" /> : <Tag tone="accent">From Q&A</Tag>}
          <button onClick={() => removePin(pin.id)} className="cursor-pointer px-1 text-muted hover:text-ink" aria-label="Remove pin">✕</button>
        </>
      }
    >
      {filterActive && <p className="mb-2 text-[11px] text-warn">The dashboard filter does not apply to this tile.</p>}
      {sqlTile && <p className="mb-2 text-[11px] text-muted">Your SQL decides what this shows. The Brief's Checks do not cover it.</p>}
      {pin.error ? <p className="text-xs text-bad">{pin.error}</p> : <AutoChart rows={pin.rows} columns={pin.columns} kind={pin.chart} />}
    </Card>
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
