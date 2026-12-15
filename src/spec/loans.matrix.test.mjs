// Every dashboard chart over the real sample loans, under every combination of its menu options.
// Each chart is built as the dashboard builds it, its SQL runs in DuckDB, and the numbers are compared
// with ones worked out from the CSV alone (scripts/loans-truth.mjs). With CLICKHOUSE_URL (and CLICKHOUSE_USER,
// CLICKHOUSE_PASSWORD) set, every case runs again on ClickHouse as a Live dataset: the loans are put in a table of
// their own, the SQL is written in ClickHouse's dialect, and the views are written into each query.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
import { dateTextSql, setDialect } from '../core/dialect';
import { inlineViews } from '../core/live';
import { applyPatch, categoryPatch, relativePatch } from '../core/chartSpec';
import { factsQuery, parseFacts } from '../core/tileFacts';
import { semanticTypes } from '../core/semantic';
import { lendingPack as pack } from '../domain/lending';
import { loansTruth } from '../../scripts/loans-truth.mjs';
import { buildSpec, drawFactsOf } from './buildSpec';
import { compile, DRAW_OPTIONS } from './compile';

const FILE = 'public/sample/loans.csv';
const require = createRequire(import.meta.url);
const num = (v) => (v == null ? v : Number(v));

let brief, fields, truth;
/** The SQL each database runs, answered once: most options change only the look, so many cases ask the same. */
const engines = {};
const server = process.env.CLICKHOUSE_URL;
const DATABASES = ['duckdb', ...(server ? ['clickhouse'] : [])];
let db = 'duckdb';
const query = (sql) => engines[db](sql);
/** Build SQL as the app would for the database under test. */
const on = (f) => { setDialect(db); try { return f(); } finally { setDialect('duckdb'); } };

async function clickhouse(sql, { write = false, body } = {}) {
  const auth = Buffer.from(`${process.env.CLICKHOUSE_USER ?? 'default'}:${process.env.CLICKHOUSE_PASSWORD ?? ''}`).toString('base64');
  const params = new URLSearchParams({ output_format_json_quote_64bit_integers: '0', ...(write ? {} : { readonly: '1' }) });
  if (body != null) params.set('query', sql);
  const res = await fetch(`${server}/?${params}`, { method: 'POST', headers: { Authorization: `Basic ${auth}` }, body: body ?? (write ? sql : `${sql} FORMAT JSON`) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${text.slice(0, 300)}\n${sql.slice(0, 300)}`);
  return write ? null : JSON.parse(text).data;
}

/** ClickHouse's column type for a DuckDB one, for the test's own copy of the loans. */
const houseType = (t) => `Nullable(${{ VARCHAR: 'String', DATE: 'Date', BIGINT: 'Int64', INTEGER: 'Int32', DOUBLE: 'Float64', BOOLEAN: 'Bool' }[t] ?? 'String'})`;

beforeAll(async () => {
  if (!existsSync(FILE)) throw new Error(`${FILE} is missing: run "pnpm sample".`);
  const csv = readFileSync(FILE, 'utf8');
  truth = loansTruth(csv);
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const wasm = require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm');
  const bundle = { mainModule: wasm, mainWorker: '' };
  const duckDb = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await duckDb.instantiate(() => {});
  duckDb.open({ query: { castBigIntToDouble: true } });
  const con = duckDb.connect();
  const duck = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
  const once = (run) => { const seen = new Map(); return async (sql) => { if (!seen.has(sql)) seen.set(sql, await run(sql)); return seen.get(sql); }; };
  engines.duckdb = once(async (sql) => duck(sql));
  duckDb.registerFileText('loans.csv', csv);
  duck(`CREATE TABLE raw AS SELECT * FROM read_csv('loans.csv')`);
  const columns = duck('DESCRIBE raw').map((c) => ({ name: c.column_name, type: c.column_type, nullPct: 0, distinct: num(duck(`SELECT count(DISTINCT "${c.column_name}") AS n FROM raw`)[0].n) }));
  const range = duck(`SELECT CAST(min(issue_date) AS VARCHAR) AS lo, CAST(max(issue_date) AS VARCHAR) AS hi FROM raw`)[0];
  Object.assign(columns.find((c) => c.name === 'issue_date'), { min: range.lo, max: range.hi });
  const profile = { table: 'raw', fileName: 'loans.csv', rows: num(duck('SELECT count(*) AS n FROM raw')[0].n), fingerprint: 'loans', columns };
  brief = reduceBrief(emptyBrief(), { type: 'draft', fields: pack.draftFields(profile) });
  fields = semanticTypes(profile, pack.derivedColumns);
  duck(`CREATE VIEW "${pack.viewName}" AS ${pack.compileSelect(brief)}`);

  if (server) {
    // The same loans in ClickHouse, then the dashboard's view as a Live dataset keeps it: recorded, not created.
    const table = 'datapier_test.matrix_loans';
    await clickhouse('CREATE DATABASE IF NOT EXISTS datapier_test', { write: true });
    await clickhouse(`CREATE OR REPLACE TABLE ${table} (${columns.map((c) => `"${c.name}" ${houseType(c.type)}`).join(', ')}) ENGINE = Memory`, { write: true });
    await clickhouse(`INSERT INTO ${table} FORMAT CSVWithNames`, { write: true, body: csv });
    setDialect('clickhouse');
    const views = { [pack.viewName]: pack.compileSelect(brief) };
    setDialect('duckdb');
    engines.clickhouse = once((sql) => clickhouse(inlineViews(sql, views, `SELECT * FROM ${table}`, 'raw')));
  }
});

/** The patch the tile menu makes for these options. */
function patchFor(spec, o) {
  let p = { mark: o.draw };
  if (o.values === 'relative') p = { ...p, ...relativePatch(spec, true) };
  if (o.show !== undefined) p = { ...p, ...categoryPatch(spec, { top: o.show }) };
  if (o.sort) {
    const merged = applyPatch(spec, p);
    p = { ...p, ...categoryPatch(merged, { sort: o.sort }) };
  }
  return { ...p, scales: { value: { type: o.scale } }, look: { labels: o.labels, width: o.width } };
}

async function draw(id, patch) {
  const base = pack.charts(brief).find((c) => c.id === id);
  const ctx = { brief, measures: pack.measures(brief), fields, view: pack.viewName };
  const out = on(() => compile(applyPatch(base.spec, patch), ctx));
  if (!out.ok) throw new Error(out.error);
  const sql = on(() => factsQuery(out.shape, pack.viewName));
  const facts = sql ? drawFactsOf(parseFacts(out.shape, (await query(sql))[0])) : {};
  const built = on(() => buildSpec(pack, brief, [{ id, source: { kind: 'brief', chartId: id }, patch }], 1000, { [id]: facts }, fields));
  expect(built.failed ?? []).toEqual([]);
  // Every text a chart prints from its own query runs, the average line's number among them.
  for (const m of built.charts[0].spec.plot ?? []) {
    if (m.mark === 'text' && m.text?.sql) expect((await query(`SELECT ${m.text.sql} AS t FROM "${m.data.from}"`))[0].t).toMatch(/\d/);
  }
  return { shape: out.shape, chart: built.charts[0] };
}

const cross = (axes) => Object.entries(axes).reduce((all, [k, vs]) => all.flatMap((o) => vs.map((v) => ({ ...o, [k]: v }))), [{}]);
const name = (o) => Object.entries(o).map(([k, v]) => `${k}=${v ?? 'default'}`).join(' ');

const LOOK = { labels: ['auto', 'rotate', 'hide'], width: [50, 100] };
const CATEGORY = { draw: ['bar', 'point'], values: ['plain', 'relative'], scale: ['linear', 'sqrt', 'log'], show: [0, 10, 15, 25], sort: [undefined, 'label', 'value'], ...LOOK };

/** Each value sits inside the axis the chart fixes; an axis with no fixed range fits its data by itself. */
function expectInsideAxis(plot, ch, values) {
  const domain = plot[`${ch}Domain`];
  if (!domain) return;
  expect(Math.min(...values), 'lowest value is on the axis').toBeGreaterThanOrEqual(domain[0]);
  expect(Math.max(...values), 'highest value is on the axis').toBeLessThanOrEqual(domain[1]);
}

for (const dbName of DATABASES) {
  describe(dbName, () => {
    beforeAll(() => { db = dbName; });

    describe.each(['rate_by_grade', 'lent_by_state'])(`${dbName} · loans · %s`, (id) => {
      it.each(cross(CATEGORY).map((o) => [name(o), o]))('%s', async (_, o) => {
        const { shape, chart } = await draw(id, patchFor(pack.charts(brief).find((c) => c.id === id).spec, o));
        const t = truth[id];
        const mark = chart.spec.plot[0];
        const sideways = typeof mark.y === 'string';
        const [cat, value, ch] = sideways ? [mark.y, mark.x.sql, 'x'] : [mark.x, mark.y.sql, 'y'];
        const got = Object.fromEntries((await query(`SELECT "${cat}" AS c, ${value} AS v FROM "${pack.viewName}" GROUP BY 1`)).map((r) => [r.c, num(r.v)]));

        const zero = o.values === 'relative' ? t.zero : 0;
        expect(Object.keys(got).sort()).toEqual(Object.keys(t.values));
        for (const [c, v] of Object.entries(t.values)) expect(got[c], c).toBeCloseTo(v - zero, 6);
        expectInsideAxis(chart.spec, ch, Object.values(got));

        // The number on the average line, or the zero the legend names.
        const overall = num((await query(`SELECT ${shape.overall.sql} AS v FROM ${shape.overall.view}`))[0].v);
        expect(overall).toBeCloseTo(t.zero, 6);
        if (o.values === 'relative') {
          expect(Math.min(...Object.values(got)), 'some are below average').toBeLessThan(0);
          expect(Math.max(...Object.values(got)), 'some are above average').toBeGreaterThan(0);
        }

        // The card and menu say how many are shown, whatever the mark.
        const limit = mark.sort?.[sideways ? 'y' : 'x'] && mark.sort.limit;
        expect(limit || undefined).toBe(o.show || undefined);
        expect(chart.shown).toBe(o.show || undefined);
        expect(chart.total).toBe(Object.keys(t.values).length);
      });

      it('offers no option that does nothing for how it is drawn', async () => {
        for (const d of ['bar', 'point']) for (const values of ['plain', 'relative']) {
          const spec = pack.charts(brief).find((c) => c.id === id).spec;
          const plain = await draw(id, patchFor(spec, { draw: d, values, scale: 'linear' }));
          if (!DRAW_OPTIONS[plain.shape.type].includes('scale')) continue;
          for (const scale of ['sqrt', 'log']) expect((await draw(id, patchFor(spec, { draw: d, values, scale }))).chart.spec, `${d} ${values} ${scale}`).not.toEqual(plain.chart.spec);
        }
      });
    });

    describe(`${dbName} · loans · rate_by_month`, () => {
      it.each(cross({ scale: ['linear', 'sqrt', 'log'], ...LOOK }).map((o) => [name(o), o]))('%s', async (_, { scale, ...look }) => {
        const { chart } = await draw('rate_by_month', { scales: { value: { type: scale } }, look });
        const mark = chart.spec.plot[0];
        const got = Object.fromEntries((await query(`SELECT ${on(() => dateTextSql(`"${mark.x}"`, '%Y-%m'))} AS c, ${mark.y.sql} AS v FROM "${pack.viewName}" GROUP BY 1 ORDER BY 1`)).map((r) => [r.c, num(r.v)]));
        expect(Object.keys(got)).toEqual(Object.keys(truth.rate_by_month.values));
        for (const [c, v] of Object.entries(truth.rate_by_month.values)) expect(got[c], c).toBeCloseTo(v, 6);
        expectInsideAxis(chart.spec, 'y', Object.values(got));
      });
    });

    describe(`${dbName} · loans · int_rate_hist`, () => {
      it.each(cross({ scale: ['linear', 'sqrt', 'log'], ...LOOK }).map((o) => [name(o), o]))('%s', async (_, { scale, ...look }) => {
        const { chart } = await draw('int_rate_hist', { scales: { rows: { type: scale } }, look });
        const mark = chart.spec.plot[0];
        const got = Object.fromEntries((await query(`SELECT floor("${mark.x.bin}") AS c, count(*) AS v FROM "${pack.viewName}" GROUP BY 1`)).map((r) => [`from ${String(num(r.c)).padStart(2, '0')}`, num(r.v)]));
        expect(got).toEqual(truth.int_rate_hist.values);
        expectInsideAxis(chart.spec, 'y', Object.values(got));
      });
    });
  });
}
