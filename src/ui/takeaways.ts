// The takeaways as they read now. The ones an AI wrote follow the filters, the zooms and the selection; a person's stay as
// they are (core/takeaway.ts). Asked for once the change has settled, and never while a range filter is being dragged.
import { useEffect, useMemo, useRef, useState } from 'react';
import { brief as currentBrief, fieldTypes, tileShape, tileSpec, useApp, viewFor, writtenFor, type TileData } from '../app/store';
import { DEFAULT_TOP } from '../spec/buildSpec';
import { channelName } from '../spec/compile';
import { drawnSpec, isValue } from '../core/chartSpec';
import type { Tile } from '../core/layout';
import type { DomainPack, Kpi } from '../core/pack';
import { isTotal } from '../core/selectionWords';
import { dashboardLine, lineOf, lineOfRows, lineQuery, needsLine, NO_LINE, shownTakeaway, valueSql, type ShownTakeaway, type ValueWords } from '../core/takeaway';
import { query, type Row } from '../engine/duckdb';
import { drawnFrom } from './Charts';
import { formatKpi, selectedSql } from './Kpis';
import { listSource } from './ListChart';

/** How long the filters have to rest before the lines are worked out again: a brush across a chart narrows many times a second. */
export const SETTLE = 250;
const DASHBOARD = 'dashboard';

/** A line to work out: from a query, or at once from rows that are already here. */
interface Job { id: string; sql: string; say: (rows: Row[]) => string }

/** What the other charts select, as this chart sees it: its own selection doesn't narrow it. */
const selectedElsewhere = (tile: string) => {
  const plot = drawnFrom(tile), list = listSource(tile);
  return selectedSql(false, (c) => {
    const source = c.source as { mark?: { plot?: unknown } } | undefined;
    return !(plot && source?.mark?.plot === plot) && !(list && c.source === list);
  });
};

/** What a chart's value is called: as a person says it, without the axis's units. */
function valueWords(tile: Tile, pack: DomainPack): ValueWords {
  const spec = drawnSpec(tileSpec(tile)), shape = tileShape(tile)!, brief = currentBrief(), measures = pack.measures(brief);
  const value = spec.mark === 'histogram' ? spec.x : isValue(spec.y) ? spec.y : spec.x;
  const said = (value?.label ?? channelName(value, { brief, measures, fields: fieldTypes() }) ?? 'Rows').replace(/_/g, ' ');
  // "Price (%)": the unit goes with the numbers.
  const plain = said.replace(/\s*\(%\)$/, '');
  const measure = value && 'measure' in value ? measures.find((m) => m.id === value.measure) : undefined;
  // "Rows" is a thing to count: what has a highest and a lowest is their number.
  const name = !value?.label && measure?.unit === 'count' && !/^(number|count)\b/i.test(plain) ? `number of ${plain.toLowerCase()}` : plain;
  const relative = !!shape.overall?.relative;
  return { name: relative ? `${name} against the ${shape.overall?.per ? 'average' : 'overall value'}` : name, relative, percent: shape.overall?.percent || plain !== said, written: shape.overall?.written, matures: !!measure?.matures };
}

/**
 * How each takeaway reads now, by Tile; `dashboard` is the one under the title. While a new line is being worked out the
 * last one stays, and without any filter the saved words are there at once.
 */
export function useTakeaways({ tiles, pack, kpis, version }: { tiles: Tile[]; pack: DomainPack; kpis: Kpi[]; version: number }): (id: string) => ShownTakeaway | undefined {
  const header = useApp((s) => s.history.present.layout.header?.takeaway);
  const brief = useApp((s) => s.history.present.brief);
  const profile = useApp((s) => s.profile);
  const views = useApp((s) => s.views);
  const selection = useApp((s) => s.selection);
  const tileData = useApp((s) => s.tileData);
  const [lines, setLines] = useState<Record<string, { sql: string; text: string }>>({});

  const { rowsOf, jobs, ready } = useMemo(() => {
    const filters = writtenFor(views?.shown), rowsOf: Record<string, string> = {}, ready: Record<string, string> = {}, jobs: Job[] = [];
    const rowsKey = (selected: string) => (selected ? `${filters}|${selected}` : filters);
    for (const t of tiles) {
      if (!t.takeaway?.suggested) continue;
      const shape = tileShape(t);
      if (!shape) {
        // Rows from a query: a table, a number or an answer. No selection narrows them, and nothing narrows your own SQL.
        const data = tileData[t.id] as TileData | undefined;
        rowsOf[t.id] = t.source.kind === 'sql' || (t.source.kind === 'answer' && !data?.where) ? t.takeaway.rows ?? '' : filters;
        if (needsLine(t.takeaway, rowsOf[t.id]) && data) ready[t.id] = data.error ? NO_LINE : lineOfRows(data.rows, data.columns);
        continue;
      }
      const selected = selectedElsewhere(t.id);
      rowsOf[t.id] = rowsKey(selected);
      if (!needsLine(t.takeaway, rowsOf[t.id])) continue;
      const words = valueWords(t, pack), spec = tileSpec(t);
      const top = [spec.x, spec.y].find((c) => c?.top !== undefined)?.top ?? DEFAULT_TOP;
      jobs.push({ id: t.id, sql: lineQuery(shape, viewFor(t.id), selected && `WHERE ${selected}`), say: (rows) => lineOf(shape, rows, words, top || Infinity) });
    }
    const selected = selectedSql();
    rowsOf[DASHBOARD] = rowsKey(selected);
    if (needsLine(header, rowsOf[DASHBOARD])) {
      // A rate or an average says how these rows differ. A total only says that they are fewer.
      const kpi = kpis.find((k) => !isTotal(k.sql));
      const select = `SELECT count(*) AS n${kpi ? `, ${kpi.sql} AS k` : ''} FROM`, narrowed = `${select} "${views?.shown || pack.viewName}" ${selected && `WHERE ${selected}`}`;
      jobs.push({
        id: DASHBOARD, sql: `SELECT 1 AS part, * FROM (${narrowed}) AS a UNION ALL SELECT 2 AS part, * FROM (${select} "${pack.viewName}") AS b ORDER BY 1`,
        say: ([now, all]) => dashboardLine(Number(now.n), Number(all.n), kpi && { label: kpi.label, now: formatKpi(now.k, kpi.format), all: formatKpi(all.k, kpi.format) }),
      });
    }
    return { rowsOf, jobs, ready };
    // `profile` and `version`: the same query reads other data. `selection` is a new object at every change of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiles, header, brief, profile, views, selection, tileData, pack, kpis, version]);

  const latest = useRef(jobs);
  latest.current = jobs;
  const wanted = jobs.map((j) => `${j.id} ${j.sql}`).join('\n');
  useEffect(() => {
    // Nothing is narrowed: the next filter starts from the saved words, not from the last one's line.
    if (!wanted) { setLines((was) => (Object.keys(was).length ? {} : was)); return; }
    let alive = true;
    const wait = setTimeout(() => {
      const asked = latest.current;
      void Promise.all(asked.map(async ({ id, sql, say }) => {
        const text = await query(sql, `Takeaway: ${id}`).then(say).catch(() => NO_LINE);
        return [id, { sql, text }] as const;
      })).then((found) => { if (alive) setLines(Object.fromEntries(found)); });
    }, SETTLE);
    return () => { alive = false; clearTimeout(wait); };
  }, [wanted, version]);

  return (id) => shownTakeaway(id === DASHBOARD ? header : tiles.find((t) => t.id === id)?.takeaway, rowsOf[id] ?? '', ready[id] ?? lines[id]?.text);
}
