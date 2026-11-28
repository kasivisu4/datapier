import { useEffect, useRef, useState } from 'react';
import { astToDOM, parseSpec } from '@uwdata/mosaic-spec';
import { Selection } from '@uwdata/vgplot';
import type { Row } from '../engine/duckdb';
import type { ChartKind } from '../app/store';
import { BLUE } from '../spec/buildSpec';
import { cell, headline, pct } from './format';

/** One cross-filter selection shared by every chart on the dashboard. */
export const dashboardFilter = Selection.crossfilter();
const sharedParams = () => new Map<string, unknown>([['filter', dashboardFilter]]);

export function MosaicChart({ spec, version }: { spec: Record<string, unknown>; version: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(spec);

  useEffect(() => {
    let cancelled = false;
    let el: Element | null = null;
    setError(null);
    (async () => {
      try {
        const ast = parseSpec(spec as never);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { element } = await astToDOM(ast, { params: sharedParams() as any });
        if (cancelled) return;
        el = element as Element;
        ref.current?.replaceChildren(el);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      el?.remove();
    };
  }, [key, version]);

  return (
    <div className="mosaic-chart min-h-[200px]">
      {error && <p className="text-xs text-bad">This chart could not be drawn: {error}</p>}
      <div ref={ref} />
    </div>
  );
}

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Small chart for answers and pinned tiles: line, bar, number or table. */
export function AutoChart({ rows, columns, kind, height = 170 }: { rows: Row[]; columns: string[]; kind: ChartKind; height?: number }) {
  if (!rows.length) return <p className="text-xs text-muted">No rows.</p>;
  // Prefer a rate or share; otherwise the last number column.
  const nums = columns.filter((c, i) => i > 0 && isNum(rows[0][c]));
  const numCol = nums.find((c) => /rate|pct|percent|share/i.test(c)) ?? nums.at(-1) ?? columns.find((c) => isNum(rows[0][c]));
  // A single number only when asked for, or when the result is one value. A one-row result with
  // several columns is a record: picking one of its numbers would hide the rest.
  if (kind !== 'table' && (kind === 'number' || (rows.length === 1 && columns.length === 1 && numCol))) {
    const v = rows[0][numCol ?? columns[0]];
    const label = numCol ?? columns[0];
    return (
      <div className="py-2">
        <div className="break-words text-3xl font-semibold tabular-nums" title={String(v)}>{/pct|rate|percent/i.test(label) && isNum(v) ? pct(v as number) : isNum(v) ? headline(v as number) : cell(v)}</div>
        <div className="text-xs text-muted mt-1">{label.replaceAll('_', ' ')}</div>
      </div>
    );
  }
  if (kind === 'table' || !numCol || columns.length < 2) return <ResultTable rows={rows} columns={columns} max={8} />;
  const xCol = columns[0] === numCol ? columns[1] : columns[0];
  const data = rows.slice(0, 60).map((r) => ({ x: String(r[xCol]), y: Number(r[numCol]) }));
  return <MiniChart data={data} kind={kind === 'line' ? 'line' : 'bar'} yLabel={numCol} height={height} />;
}

function MiniChart({ data, kind, yLabel, height }: { data: { x: string; y: number }[]; kind: 'line' | 'bar'; yLabel: string; height: number }) {
  const W = 420, H = height, m = { l: 40, r: 10, t: 10, b: 24 };
  const max = Math.max(0, ...data.map((d) => d.y));
  const min = Math.min(0, ...data.map((d) => d.y));
  const yMax = niceMax(max);
  const xw = (W - m.l - m.r) / data.length;
  const y = (v: number) => m.t + (H - m.t - m.b) * (1 - (v - min) / (yMax - min || 1));
  const x = (i: number) => m.l + xw * i + xw / 2;
  const ticks = [0, 0.5, 1].map((t) => min + (yMax - min) * t);
  const every = Math.ceil(data.length / 8);
  const isPct = /pct|rate|percent/i.test(yLabel);
  const fmtY = (v: number) => (isPct ? `${+v.toFixed(1)}%` : Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `${+(v / 1e3).toFixed(0)}K` : `${+v.toFixed(1)}`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${kind} chart of ${yLabel}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke="#ecebe6" />
          <text x={m.l - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#8a877f">{fmtY(t)}</text>
        </g>
      ))}
      {kind === 'bar'
        ? data.map((d, i) => (
            <rect key={i} x={x(i) - Math.max(1, xw * 0.36)} width={Math.max(2, xw * 0.72)} y={Math.min(y(d.y), y(0))} height={Math.abs(y(0) - y(d.y))} rx={2} fill={BLUE}>
              <title>{`${d.x}: ${fmtY(d.y)}`}</title>
            </rect>
          ))
        : (
          <>
            <path d={data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.y)}`).join('')} fill="none" stroke={BLUE} strokeWidth={2} />
            {data.map((d, i) => (
              <circle key={i} cx={x(i)} cy={y(d.y)} r={6} fill="transparent">
                <title>{`${d.x}: ${fmtY(d.y)}`}</title>
              </circle>
            ))}
          </>
        )}
      {data.map((d, i) => (i % every === 0 ? <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="#8a877f">{d.x.length > 10 ? d.x.slice(0, 7) : d.x}</text> : null))}
    </svg>
  );
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const s of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * p >= v) return s * p;
  return 10 * p;
}

export function ResultTable({ rows, columns, max = 200 }: { rows: Row[]; columns: string[]; max?: number }) {
  return (
    <div className="overflow-auto max-h-[420px] rounded border border-line">
      <table className="w-full text-xs tabular-nums">
        <thead className="sticky top-0 bg-[#f6f5f1]">
          <tr>{columns.map((c) => <th key={c} className="px-2.5 py-1.5 text-left font-medium text-ink-2 whitespace-nowrap">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, max).map((r, i) => (
            <tr key={i} className="border-t border-line">
              {columns.map((c) => <td key={c} className={`px-2.5 py-1 whitespace-nowrap ${typeof r[c] === 'number' ? 'text-right' : ''}`}>{cell(r[c])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > max && <p className="px-2.5 py-1.5 text-[11px] text-muted">Showing {max} of {rows.length} rows.</p>}
    </div>
  );
}

/** Evidence for a question: the headline number under each option. */
export function ImpactBars({ values, labels, current, unit = '%' }: { values: Record<string, number>; labels: Record<string, string>; current: string | null; unit?: string }) {
  const entries = Object.entries(values).filter(([, v]) => Number.isFinite(v));
  const max = Math.max(...entries.map(([, v]) => v), 0.0001);
  return (
    <div className="space-y-1.5">
      {entries.map(([id, v]) => (
        <div key={id} className="grid grid-cols-[1fr_auto] items-center gap-2">
          <div>
            <div className="text-[11px] text-ink-2 truncate">{labels[id] ?? id}{id === current && <span className="text-muted"> · drafted</span>}</div>
            <div className="h-2 rounded-r-sm bg-[#efeee9]">
              <div className="h-2 rounded-r-sm" style={{ width: `${(v / max) * 100}%`, background: id === current ? BLUE : '#d6d4cd' }} />
            </div>
          </div>
          <div className="text-xs font-semibold tabular-nums w-14 text-right">{unit === '%' ? pct(v) : Math.round(v).toLocaleString('en-US')}</div>
        </div>
      ))}
    </div>
  );
}
