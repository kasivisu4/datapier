// "What's running": folded, and for whoever wants to check. Each chart's settings, its query, how long it takes, how
// many rows it reads and how many it comes back with. The queries run when this is opened, one at a time.
import { useEffect, useState } from 'react';
import { sqlBehind, tileSpec, useApp, viewFor } from '../app/store';
import { isBlock, type Tile } from '../core/layout';
import { quoteIdent } from '../core/pack';
import { query } from '../engine/duckdb';
import { chartYaml } from '../spec/chartYaml';
import { int } from './format';
import { SqlBlock } from './SqlBlock';

/** @guide checks 90 What's running
 * [[What's running]], under the dashboard, shows how every chart is worked out: its settings, its query, the rows it reads, the rows it comes back with and how long that took just now. A selection on a chart isn't in these queries, and the chart library's own queries are in the [logs](privacy).
 */

interface Timed { sql: string; read: number; back: number; ms: number }
type Got = Timed | { error: string } | null;

export function WhatsRunning({ tiles, titleOf, rows }: { tiles: Tile[]; titleOf: (id: string) => string; rows: number | null }) {
  const profile = useApp((s) => s.profile);
  const fileName = useApp((s) => s.fileName);
  const [open, setOpen] = useState(false);
  return (
    <details data-running className="card group/run" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[13px] hover:text-ink"><span aria-hidden className="text-muted transition-transform duration-150 group-open/run:rotate-90">▸</span>What's running</summary>
      {open && (
        <div className="space-y-4 border-t border-line px-4 py-4">
          {profile && <p className="text-[13px] text-ink-2">{fileName} has {int(profile.rows)} rows.{rows != null && (rows === profile.rows ? ' All of them are used.' : ` ${int(rows)} are used, after the definitions and filters.`)}</p>}
          <Charts tiles={tiles.filter((t) => !isBlock(t))} titleOf={titleOf} />
        </div>
      )}
    </details>
  );
}

function Charts({ tiles, titleOf }: { tiles: Tile[]; titleOf: (id: string) => string }) {
  // Asked again when the rows change: new data, definitions or filters, or a chart's own settings.
  const views = useApp((s) => s.views), version = useApp((s) => s.viewVersion);
  const asked = tiles.map((t) => ({ tile: t, sql: sqlBehind(t), view: viewFor(t.id) }));
  const key = JSON.stringify(asked.map((a) => [a.tile.id, a.sql, a.view]));
  const [got, setGot] = useState<Record<string, Got>>({});
  useEffect(() => {
    let alive = true;
    void (async () => {
      // One at a time, so that no query is timed while it waits for another.
      for (const { tile, sql, view } of asked) {
        if (!sql || !alive) continue;
        let one: Got;
        try {
          const start = performance.now();
          const back = await query(sql, "What's running");
          const ms = performance.now() - start;
          const [{ n }] = await query(`SELECT count(*) AS n FROM ${quoteIdent(view)}`, "What's running");
          one = { sql, read: Number(n), back: back.length, ms };
        } catch (e) {
          one = { error: e instanceof Error ? e.message : String(e) };
        }
        if (alive) setGot((was) => ({ ...was, [tile.id]: one }));
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, views, version]);
  return (
    <>
      {asked.map(({ tile, sql }) => {
        const one = got[tile.id];
        const spec = tile.source.kind === 'brief' || tile.source.kind === 'chart' ? chartYaml(tileSpec(tile)) : '';
        return (
          <div key={tile.id} data-running-chart={tile.id}>
            <p className="mb-1 flex flex-wrap items-baseline gap-x-3 text-[12px]">
              <span className="font-medium">{titleOf(tile.id)}</span>
              {sql && <span data-timing className="tabular-nums text-muted">{!one ? 'Running…' : 'error' in one ? <span className="text-bad">{one.error}</span> : <>{int(one.read)} raw rows → {int(one.back)} rollup {one.back === 1 ? 'row' : 'rows'} · {one.ms < 10 ? one.ms.toFixed(1) : Math.round(one.ms)} ms</>}</span>}
            </p>
            {sql ? <SqlBlock sql={sql} /> : <p className="text-[12px] text-muted">No query to show for this one.</p>}
            {spec && <details className="mt-1 text-[12px]"><summary className="cursor-pointer text-muted hover:text-ink">Chart spec</summary><pre className="mt-1 overflow-x-auto rounded-md border border-line bg-faint p-2 font-mono text-[11px] leading-4">{spec}</pre></details>}
          </div>
        );
      })}
      <p className="text-[11px] text-muted">Timed just now in this browser. A selection made on a chart isn't in these queries.</p>
    </>
  );
}
