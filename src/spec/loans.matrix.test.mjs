// Every dashboard chart over the real sample loans, under every combination of its menu options.
// Each chart is built as the dashboard builds it, its SQL runs in DuckDB, and the numbers are compared
// with ones worked out from the CSV alone (scripts/loans-truth.mjs).
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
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

let query, brief, fields, truth;

beforeAll(async () => {
  if (!existsSync(FILE)) throw new Error(`${FILE} is missing: run "pnpm sample".`);
  const csv = readFileSync(FILE, 'utf8');
  truth = loansTruth(csv);
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const wasm = require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm');
  const bundle = { mainModule: wasm, mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({ query: { castBigIntToDouble: true } });
  const con = db.connect();
  // Most options change only the look, so many cases ask the same question: answer it once.
  const seen = new Map();
  query = (sql) => {
    if (!seen.has(sql)) seen.set(sql, con.query(sql).toArray().map((r) => r.toJSON()));
    return seen.get(sql);
  };
  db.registerFileText('loans.csv', csv);
  query(`CREATE TABLE raw AS SELECT * FROM read_csv('loans.csv')`);
  const columns = query('DESCRIBE raw').map((c) => ({ name: c.column_name, type: c.column_type, nullPct: 0, distinct: num(query(`SELECT count(DISTINCT "${c.column_name}") AS n FROM raw`)[0].n) }));
  const range = query(`SELECT CAST(min(issue_date) AS VARCHAR) AS lo, CAST(max(issue_date) AS VARCHAR) AS hi FROM raw`)[0];
  Object.assign(columns.find((c) => c.name === 'issue_date'), { min: range.lo, max: range.hi });
  const profile = { table: 'raw', fileName: 'loans.csv', rows: num(query('SELECT count(*) AS n FROM raw')[0].n), fingerprint: 'loans', columns };
  brief = reduceBrief(emptyBrief(), { type: 'draft', fields: pack.draftFields(profile) });
  fields = semanticTypes(profile, pack.derivedColumns);
  query(`CREATE VIEW "${pack.viewName}" AS ${pack.compileSelect(brief)}`);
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

function draw(id, patch) {
  const base = pack.charts(brief).find((c) => c.id === id);
  const ctx = { brief, measures: pack.measures(brief), fields, view: pack.viewName };
  const out = compile(applyPatch(base.spec, patch), ctx);
  if (!out.ok) throw new Error(out.error);
  const sql = factsQuery(out.shape, pack.viewName);
  const facts = sql ? drawFactsOf(parseFacts(out.shape, query(sql)[0])) : {};
  const built = buildSpec(pack, brief, [{ id, source: { kind: 'brief', chartId: id }, patch }], 1000, { [id]: facts }, fields);
  expect(built.failed ?? []).toEqual([]);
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

describe.each(['rate_by_grade', 'lent_by_state'])('loans · %s', (id) => {
  it.each(cross(CATEGORY).map((o) => [name(o), o]))('%s', (_, o) => {
    const { shape, chart } = draw(id, patchFor(pack.charts(brief).find((c) => c.id === id).spec, o));
    const t = truth[id];
    const mark = chart.spec.plot[0];
    const sideways = typeof mark.y === 'string';
    const [cat, value, ch] = sideways ? [mark.y, mark.x.sql, 'x'] : [mark.x, mark.y.sql, 'y'];
    const got = Object.fromEntries(query(`SELECT "${cat}" AS c, ${value} AS v FROM "${pack.viewName}" GROUP BY 1`).map((r) => [r.c, num(r.v)]));

    const zero = o.values === 'relative' ? t.zero : 0;
    expect(Object.keys(got).sort()).toEqual(Object.keys(t.values));
    for (const [c, v] of Object.entries(t.values)) expect(got[c], c).toBeCloseTo(v - zero, 6);
    expectInsideAxis(chart.spec, ch, Object.values(got));

    // The number on the average line, or the zero the legend names.
    const overall = num(query(`SELECT ${shape.overall.sql} AS v FROM ${shape.overall.view}`)[0].v);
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

  it('offers no option that does nothing for how it is drawn', () => {
    for (const d of ['bar', 'point']) for (const values of ['plain', 'relative']) {
      const spec = pack.charts(brief).find((c) => c.id === id).spec;
      const plain = draw(id, patchFor(spec, { draw: d, values, scale: 'linear' }));
      if (!DRAW_OPTIONS[plain.shape.type].includes('scale')) continue;
      for (const scale of ['sqrt', 'log']) expect(draw(id, patchFor(spec, { draw: d, values, scale })).chart.spec, `${d} ${values} ${scale}`).not.toEqual(plain.chart.spec);
    }
  });
});

describe('loans · rate_by_month', () => {
  it.each(cross({ scale: ['linear', 'sqrt', 'log'], ...LOOK }).map((o) => [name(o), o]))('%s', (_, { scale, ...look }) => {
    const { chart } = draw('rate_by_month', { scales: { value: { type: scale } }, look });
    const mark = chart.spec.plot[0];
    const got = Object.fromEntries(query(`SELECT strftime("${mark.x}", '%Y-%m') AS c, ${mark.y.sql} AS v FROM "${pack.viewName}" GROUP BY 1 ORDER BY 1`).map((r) => [r.c, num(r.v)]));
    expect(Object.keys(got)).toEqual(Object.keys(truth.rate_by_month.values));
    for (const [c, v] of Object.entries(truth.rate_by_month.values)) expect(got[c], c).toBeCloseTo(v, 6);
    expectInsideAxis(chart.spec, 'y', Object.values(got));
  });
});

describe('loans · int_rate_hist', () => {
  it.each(cross({ scale: ['linear', 'sqrt', 'log'], ...LOOK }).map((o) => [name(o), o]))('%s', (_, { scale, ...look }) => {
    const { chart } = draw('int_rate_hist', { scales: { rows: { type: scale } }, look });
    const mark = chart.spec.plot[0];
    const got = Object.fromEntries(query(`SELECT floor("${mark.x.bin}") AS c, count(*) AS v FROM "${pack.viewName}" GROUP BY 1`).map((r) => [`from ${String(num(r.c)).padStart(2, '0')}`, num(r.v)]));
    expect(got).toEqual(truth.int_rate_hist.values);
    expectInsideAxis(chart.spec, 'y', Object.values(got));
  });
});
