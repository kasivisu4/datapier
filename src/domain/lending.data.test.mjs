// What the lending dashboard's first charts say by themselves, over the real sample loans in DuckDB, with no model.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
import { maturesOverTime, newestLower } from '../core/maturing';
import { semanticTypes } from '../core/semantic';
import { lineOf, lineQuery, ownTakeaway } from '../core/takeaway';
import { compile } from '../spec/compile';
import { lendingPack as pack } from './lending';

const FILE = 'public/sample/loans.csv';
const require = createRequire(import.meta.url);
let run, brief, fields;

beforeAll(async () => {
  if (!existsSync(FILE)) throw new Error(`${FILE} is missing: run "pnpm sample".`);
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({ query: { castBigIntToDouble: true } });
  const con = db.connect();
  run = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
  db.registerFileText('loans.csv', readFileSync(FILE, 'utf8'));
  run(`CREATE TABLE raw AS SELECT * FROM read_csv('loans.csv')`);
  const columns = run('DESCRIBE raw').map((c) => ({ name: c.column_name, type: c.column_type, nullPct: 0, distinct: Number(run(`SELECT count(DISTINCT "${c.column_name}") AS n FROM raw`)[0].n) }));
  const [range] = run('SELECT CAST(min(issue_date) AS VARCHAR) AS lo, CAST(max(issue_date) AS VARCHAR) AS hi FROM raw');
  Object.assign(columns.find((c) => c.name === 'issue_date'), { min: range.lo, max: range.hi });
  const profile = { table: 'raw', fileName: 'loans.csv', rows: 1, fingerprint: 'loans', columns };
  brief = reduceBrief(emptyBrief(), { type: 'draft', fields: pack.draftFields(profile) });
  fields = semanticTypes(profile, pack.derivedColumns);
  run(`CREATE VIEW "${pack.viewName}" AS ${pack.compileSelect(brief)}`);
});

const chart = (id) => pack.charts(brief).find((c) => c.id === id);
function read(id, where) {
  const { spec } = chart(id), measures = pack.measures(brief);
  const out = compile(spec, { brief, measures, fields, view: pack.viewName });
  if (!out.ok) throw new Error(out.error);
  const rows = run(lineQuery(out.shape, pack.viewName, where));
  const matures = maturesOverTime(spec, measures, pack.derivedColumns);
  return {
    text: ownTakeaway(where ?? '', lineOf(out.shape, rows, { name: chart(id).title, matures: !!matures }))?.text,
    note: matures && newestLower(rows.map((r) => ({ at: String(r.c), v: Number(r.v) })), matures.after) ? matures.note : undefined,
  };
}
const CHARGED_OFF = `WHERE "loan_status" = 'Charged Off'`;

describe('The first charts of a loans file', () => {
  it('each say something without a model, and something else under a filter', () => {
    const ids = pack.charts(brief).map((c) => c.id);
    expect(ids).toHaveLength(4);
    for (const id of ids) {
      const all = read(id).text, some = read(id, CHARGED_OFF).text;
      expect(all, id).toMatch(/\d/);
      expect(some, id).toMatch(/\d/);
      expect(some, id).not.toBe(all);
      expect(read(id).text, id).toBe(all);
    }
  });
  it('explain why newer months look lower only while they do', () => {
    expect(read('rate_by_month').note).toMatch(/less time to default/);
    const flat = read('rate_by_month', CHARGED_OFF);
    expect(flat.text).toMatch(/^Default rate by month is 100 in all \d+ shown\.$/);
    expect(flat.note).toBeUndefined();
    // None of these is in default in any month: level again, at nothing.
    expect(read('rate_by_month', `WHERE "loan_status" = 'Fully Paid'`).note).toBeUndefined();
    expect(read('rate_by_month', `WHERE "loan_status" = 'No such status'`)).toMatchObject({ note: undefined });
    // By grade there are no newer months.
    expect(read('rate_by_grade').note).toBeUndefined();
  });
});
