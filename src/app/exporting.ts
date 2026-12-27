// PNG of a chart and CSV of a table or of the filtered rows, saved on this computer. Columns that may say who someone
// is never go into either. The rows of a Data Product are for those who could make one: a Viewer takes away the charts.
import { fileNameOf, FORMULA_START, namedIn, toCsv } from '../core/csv';
import { andWhere, scopeSql } from '../core/filter';
import { personalIn } from '../core/personal';
import { quoteIdent, type DomainPack } from '../core/pack';
import { exportCsv, isLive, query } from '../engine/duckdb';
import { logEvent } from './log';
import { iMay } from './person';
import { narrowing, sqlBehind, tiles, useApp, viewFor } from './store';

/** What only the screen knows. ui/exportScreen.ts fills it in. */
export interface Screen {
  /** The chart as it is drawn. */
  png(tile: string, title: string, note: string): Promise<Blob>;
  /** What is selected on the charts, as SQL: for one chart, without its own selection. */
  selected(tile?: string): string;
}
let screen: Screen | null = null;
export const onScreen = (s: Screen) => { screen = s; };

function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  // The browser reads it after the click.
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  logEvent({ kind: 'app', source: 'Export', title: `Saved ${name} on this computer`, status: 'ok', response: { bytes: blob.size } });
}

function personalColumns(): string[] {
  const s = useApp.getState();
  return [...personalIn(s.profile?.columns ?? [], s.product?.at.metadata.datasets[0]?.columns).keys()];
}

/** A chart's tile and query, refused when the query is about who someone is. */
function chartOf(id: string) {
  const tile = tiles().find((t) => t.id === id);
  const sql = tile && sqlBehind(tile);
  if (!tile || !sql) throw new Error('This chart has no table to export.');
  const personal = namedIn(sql, personalColumns());
  if (personal.length) throw new Error(`Not exported: this chart reads ${personal.join(', ')}, which may say who someone is.`);
  return { tile, sql };
}

export async function exportPng(id: string, title: string): Promise<{ file: string }> {
  chartOf(id);
  if (!screen) throw new Error('No chart is on screen to take a picture of.');
  const says = [...narrowing().says, ...(useApp.getState().selection ? [useApp.getState().selection!.words] : [])];
  const file = fileNameOf(title, 'png');
  save(await screen.png(id, title, says.join(' · ')), file);
  return { file };
}

export async function exportChartCsv(id: string, title: string): Promise<{ file: string; rows: number }> {
  const { sql } = chartOf(id);
  const view = viewFor(id), selected = screen?.selected(id) ?? '';
  // The rows on screen: what is selected elsewhere narrows this chart too.
  const rows = await query(selected ? scopeSql(sql, view, `WHERE ${selected}`) : sql, 'Export CSV');
  // Your own SQL may read every column without naming one.
  const personal = new Set(personalColumns().map((c) => c.toLowerCase()));
  const columns = Object.keys(rows[0] ?? {}).filter((c) => !personal.has(c.toLowerCase()));
  const file = fileNameOf(title, 'csv');
  save(new Blob([toCsv(columns, rows)], { type: 'text/csv;charset=utf-8' }), file);
  return { file, rows: rows.length };
}

/** The rows the dashboard shows, as they are, without the columns that may say who someone is. */
export async function exportRows(pack: DomainPack): Promise<{ file: string; rows: number; leftOut: string[] }> {
  const s = useApp.getState();
  if (s.product && !iMay('draft.create')) throw new Error("Your role can export a Data Product's charts, not its rows. Ask an Owner.");
  if (isLive()) throw new Error('These rows stay on the ClickHouse server. Export a chart instead.');
  const personal = new Set(personalColumns());
  const view = viewFor(), where = andWhere('', screen?.selected() ?? '');
  const all = (await query(`DESCRIBE ${quoteIdent(view)}`, 'Export CSV')).map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
  const columns = all.filter((c) => !personal.has(c.name));
  const select = columns.map(({ name, type }) => {
    const c = quoteIdent(name);
    return type === 'VARCHAR' ? `CASE WHEN regexp_matches(${c}, '${FORMULA_START}') THEN '''' || ${c} ELSE ${c} END AS ${c}` : c;
  });
  const [{ n }] = await query(`SELECT count(*) AS n FROM ${quoteIdent(view)} ${where}`, 'Export CSV');
  const body = await exportCsv(`SELECT ${select.join(', ')} FROM ${quoteIdent(view)} ${where}`, 'Export CSV', '');
  const file = fileNameOf(`${s.fileName.replace(/\.[a-z0-9]+$/i, '')}${where || narrowing().where ? '-filtered' : ''}`, 'csv');
  save(new Blob([toCsv(columns.map((c) => c.name), []), body], { type: 'text/csv;charset=utf-8' }), file);
  return { file, rows: Number(n), leftOut: all.filter((c) => personal.has(c.name)).map((c) => c.name) };
}
