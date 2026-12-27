// The chart editor: whatever it offers must draw. Every kind of chart is switched to every other, then given
// every column and calculation its controls list, on two datasets, and each chart's SQL runs in DuckDB.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
import { applyPatch, MARKS } from '../core/chartSpec';
import { aggregatesFor, columnsFor, firstChart, grains, notesThatFit, slotsOf, withBins, withColumn, withGrain, withLabel, withMark, withValue } from '../core/chartEdit';
import { semanticTypes } from '../core/semantic';
import { factsQuery } from '../core/tileFacts';
import { genericPack } from '../domain/generic';
import { lendingPack } from '../domain/lending';
import { autoTitle, compile, compileQuery } from './compile';

const require = createRequire(import.meta.url);
const CASES = `SELECT * FROM (VALUES
  (DATE '2020-01-22', 'France', 'Europe', 10, 1, 0, true, 0), (DATE '2020-01-23', 'France', 'Europe', 30, 2, 1, false, 1), (DATE '2020-02-03', 'Korea, South', 'Asia', 50, 4, 1, true, 1),
  (DATE '2020-02-04', 'Korea, South', 'Asia', 70, NULL, 2, false, 0), (DATE '2021-03-01', 'Peru', 'America', 5, 0, 0, NULL, 1), (NULL, NULL, 'America', NULL, 3, 0, true, 0)
) t("Date", "Country", "Continent", "Confirmed", "Recovered", "Deaths", "Final", "Island")`;

const sets = {};
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({ query: { castBigIntToDouble: true } });
  const add = (pack, select) => {
    const con = db.connect();
    const seen = new Map();
    const query = (sql) => { if (!seen.has(sql)) seen.set(sql, con.query(sql).toArray().map((r) => r.toJSON())); return seen.get(sql); };
    query(`CREATE SCHEMA ${pack.id}`); query(`SET schema = '${pack.id}'`);
    query(`CREATE TABLE raw AS ${select}`);
    const columns = query('DESCRIBE raw').map((c) => ({ name: c.column_name, type: c.column_type, nullPct: 0, distinct: Number(query(`SELECT count(DISTINCT "${c.column_name}") AS n FROM raw`)[0].n) }));
    const profile = { table: 'raw', fileName: 'x.csv', rows: Number(query('SELECT count(*) AS n FROM raw')[0].n), fingerprint: 'x', columns };
    const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: pack.draftFields(profile) });
    query(`CREATE VIEW "${pack.viewName}" AS ${pack.compileSelect(brief)}`);
    sets[pack.id] = { pack, brief, query, ctx: { brief, measures: pack.measures(brief), fields: semanticTypes(profile, pack.derivedColumns), derived: pack.derivedColumns, view: pack.viewName } };
  };
  add(genericPack, CASES);
  if (!existsSync('public/sample/loans.csv')) throw new Error('public/sample/loans.csv is missing: run "pnpm sample".');
  db.registerFileText('loans.csv', readFileSync('public/sample/loans.csv', 'utf8'));
  add(lendingPack, `SELECT * FROM read_csv('loans.csv') LIMIT 3000`);
});

const dimSql = (d) => (typeof d === 'string' ? `"${d}"` : d.sql);
/** Compile a chart and run its SQL: its rows, as [group, value]. */
function rows(set, spec) {
  const { ctx, query } = set;
  if (spec.mark === 'table' || spec.mark === 'number') {
    const q = compileQuery(spec, ctx, ctx.view);
    if (!q.ok) throw new Error(`${JSON.stringify(spec)}: ${q.error}`);
    return query(q.sql).map((r) => Object.values(r));
  }
  const out = compile(spec, ctx);
  if (!out.ok) throw new Error(`${JSON.stringify(spec)}: ${out.error}`);
  const c = out.shape;
  const facts = factsQuery(c, ctx.view);
  if (facts) query(facts);
  const from = `FROM "${ctx.view}"`;
  if (c.type === 'histogram') return query(`SELECT min("${c.x}")::DOUBLE, count("${c.x}") ${from}${c.color ? ` GROUP BY ${dimSql(c.color)}` : ''}`).map((r) => Object.values(r));
  const [d, v] = c.type === 'bar-by-category' || c.type === 'line-over-time' ? [c.x, c.y] : [c.y, c.x];
  return query(`SELECT CAST(${dimSql(d)} AS VARCHAR) AS d, ${v} AS v ${from} GROUP BY 1${c.color ? `, ${dimSql(c.color)}` : ''} ORDER BY 1`).map((r) => Object.values(r));
}
const starts = (set) => [...set.pack.charts(set.brief).map((c) => c.spec), firstChart(set.ctx)];

describe.each(['generic', 'lending'])('Editing charts by hand: %s data', (id) => {
  it('switches any kind of chart to any other, and back', () => {
    const set = sets[id];
    let n = 0;
    for (const start of starts(set)) for (const a of MARKS) for (const b of MARKS) {
      const one = applyPatch(start, withMark(start, a, set.ctx));
      const two = applyPatch(one, withMark(one, b, set.ctx));
      expect(two.mark).toBe(b);
      rows(set, one); rows(set, two);
      expect(autoTitle(two, set.ctx)).not.toMatch(/undefined|Main /);
      n++;
    }
    expect(n).toBeGreaterThanOrEqual(5 * 36);
  });

  it('draws every column, calculation and date grouping the controls offer', () => {
    const set = sets[id], { ctx } = set;
    let n = 0;
    for (const start of starts(set)) for (const mark of MARKS) {
      const spec = applyPatch(start, withMark(start, mark, ctx));
      const { dim, value } = slotsOf(spec);
      if (dim) for (const f of columnsFor('dim', mark, ctx)) {
        const next = applyPatch(spec, withColumn(spec, dim, f.name, ctx));
        rows(set, next); n++;
        for (const t of grains(next[dim], ctx)?.can ?? []) { rows(set, applyPatch(next, withGrain(next, dim, t, ctx))); n++; }
      }
      if (value) {
        for (const m of ctx.measures) rows(set, applyPatch(spec, withValue(spec, value, { measure: m.id }, ctx)));
        for (const f of columnsFor('value', mark, ctx)) for (const aggregate of aggregatesFor(f)) { rows(set, applyPatch(spec, withValue(spec, value, { column: f.name, aggregate }, ctx))); n++; }
      }
      if (mark !== 'number') for (const f of columnsFor('color', mark, ctx)) { rows(set, applyPatch(spec, withColumn(spec, 'color', f.name, ctx))); n++; }
    }
    expect(n).toBeGreaterThan(500);
    // Hundreds of real queries: 2 s here, but over the usual 5 s limit on GitHub's machines.
  }, 30_000);
});

describe('What a pick means', () => {
  const at = (spec, patch) => applyPatch(spec, patch);
  it('gives the right numbers', () => {
    const set = sets.generic, { ctx } = set;
    let spec = { mark: 'bar', x: { field: 'Country' }, y: { measure: 'rows' } };
    spec = at(spec, withValue(spec, 'y', { column: 'Confirmed' }, ctx));
    expect(spec.y).toEqual({ field: 'Confirmed', aggregate: 'mean' });
    expect(rows(set, spec)).toEqual([['France', 20], ['Korea, South', 60], ['Peru', 5], [null, null]]);
    spec = at(spec, withValue(spec, 'y', { column: 'Confirmed', aggregate: 'max' }, ctx));
    spec = at(spec, withColumn(spec, 'x', 'Continent', ctx));
    expect(rows(set, spec)).toEqual([['America', 5], ['Asia', 70], ['Europe', 30]]);
    expect(autoTitle(spec, ctx)).toBe('Highest Confirmed by Continent');
    const line = at(spec, withMark(spec, 'line', ctx));
    expect(rows(set, line).map((r) => r[1])).toEqual([30, 70, 5, null]);
    expect(rows(set, at(line, withGrain(line, 'x', 'year', ctx))).map((r) => r[1])).toEqual([70, 5, null]);
  });

  it('can go finer than the month column a pack draws by', () => {
    const { ctx, pack, brief } = sets.generic;
    const line = pack.charts(brief)[0].spec;
    expect(grains(line.x, ctx)).toMatchObject({ now: 'month', can: expect.arrayContaining(['day']) });
    expect(at(line, withGrain(line, 'x', 'day', ctx)).x).toEqual({ role: 'date', time: 'day' });
    expect(rows(sets.generic, at(line, withGrain(line, 'x', 'day', ctx)))).toHaveLength(6);
  });

  it('offers no maths on text, how often it is true on a true/false column, and all of it on 0 and 1', () => {
    const { ctx } = sets.generic;
    expect(aggregatesFor(ctx.fields.Final)).toEqual(['count', 'sum', 'mean', 'distinct']);
    expect(aggregatesFor(ctx.fields.Country)).toEqual(['count', 'distinct']);
    expect(aggregatesFor(ctx.fields.Island)).toContain('mean');
    const out = compile({ mark: 'bar', x: { field: 'Country' }, y: { field: 'Continent', aggregate: 'mean' } }, ctx);
    expect(out).toMatchObject({ ok: false, error: expect.stringContaining("can't be averaged") });
  });

  it('keeps the order and limit when the category changes, and drops them where they mean nothing', () => {
    const { ctx } = sets.generic;
    const spec = { mark: 'bar', x: { field: 'Country', sort: 'value', top: 2 }, y: { field: 'Deaths', aggregate: 'sum', relative: 'average' } };
    expect(at(spec, withColumn(spec, 'x', 'Continent', ctx)).x).toEqual({ field: 'Continent', sort: 'value', top: 2 });
    expect(at(spec, withMark(spec, 'line', ctx))).toEqual({ mark: 'line', x: { role: 'date', time: 'month' }, y: { field: 'Deaths', aggregate: 'sum' } });
  });

  it('names an axis and cuts a histogram into bars, and takes both back', () => {
    const hist = { mark: 'histogram', x: { field: 'Confirmed' } };
    expect(compile(at(hist, withBins(hist, 50)), sets.generic.ctx).shape.bins).toBe(50);
    expect(at(at(hist, withBins(hist, 50)), withBins(at(hist, withBins(hist, 50)))).x).toEqual({ field: 'Confirmed' });
    expect(at(hist, withLabel(hist, 'x', ' Cases ')).x.label).toBe('Cases');
    expect(at(hist, withLabel(hist, 'x', '')).x).toEqual({ field: 'Confirmed' });
  });

  it('keeps only the notes a kind of chart can draw', () => {
    const notes = [{ kind: 'highlight', top: 1 }, { kind: 'line', value: 5, label: 'Goal' }, { kind: 'line', value: 'overall', label: 'Usual' }];
    const left = (mark) => notesThatFit({ mark, notes }).length;
    expect(['bar', 'point', 'line', 'histogram', 'table', 'number'].map(left)).toEqual([3, 3, 2, 1, 0, 0]);
  });

  it('says a kind of chart is not possible when the data has no column for it', () => {
    const ctx = { brief: emptyBrief(), measures: [{ id: 'rows', label: 'Rows', sql: 'count(*)', unit: 'count', uses: [] }], fields: { n: { name: 'n', type: 'number' } } };
    const spec = { mark: 'histogram', x: { field: 'n' } };
    expect(['line', 'bar', 'point', 'table'].map((m) => withMark(spec, m, ctx))).toEqual([null, null, null, null]);
    expect(firstChart(ctx)).toEqual({ mark: 'histogram', x: { field: 'n' } });
  });
});
