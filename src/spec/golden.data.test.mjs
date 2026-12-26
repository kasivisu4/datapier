// Holds still the SQL each compiler and pack version writes, and the numbers it gives. A published Version keeps its
// specs and not its SQL, so a change here changes numbers somebody has verified.
//
// When this fails, either undo the change, or, if it is meant: raise COMPILER_VERSION (spec/versions.ts) or the pack's
// `version`, keep the old code for the old number, and run `GOLDEN=write pnpm vitest run golden` for the new file. A file
// that exists is never written over, with -u or without. A new version of DuckDB has to give the same rows.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { PACKS } from '../domain';
import { openData } from './duckdb.fixture.mjs';
import { COMPILER_VERSION, madeBy, madeWith } from './versions';

const by = (role) => ({ role });
const CASES = {
  lending: { file: 'loans', questions: {
    'one total': { mark: 'number', y: { measure: 'amount_lent' } },
    'by group': { mark: 'bar', x: by('grade'), y: { measure: 'default_rate' } },
    'by group, some rows': { mark: 'bar', x: by('grade'), y: { field: 'int_rate', aggregate: 'median' }, filter: [{ role: 'state', keep: ['CA', 'NY'] }, { role: 'issue_date', min: '2024-01-01' }] },
    'largest few': { mark: 'bar', y: { role: 'state', top: 5 }, x: { measure: 'loans' } },
    'by quarter': { mark: 'line', x: { role: 'issue_date', time: 'quarter' }, y: { measure: 'avg_int_rate' } },
    'two groups': { mark: 'bar', y: { role: 'state', top: 2 }, x: { measure: 'loans' }, color: by('grade') },
    'against the average': { mark: 'point', y: by('grade'), x: { measure: 'default_rate', relative: 'average' } },
    'share of the total': { mark: 'bar', x: by('grade'), y: { measure: 'loans', share: 'total' }, filter: [{ field: 'is_default', keep: [1] }] },
  } },
  generic: { file: 'orders', questions: {
    'every aggregate': { mark: 'table', x: { field: 'region', sort: 'label' }, y: { field: 'price', aggregate: 'sum' } },
    ...Object.fromEntries(['count', 'mean', 'median', 'min', 'max', 'distinct'].map((aggregate) => [aggregate, { mark: 'number', y: { field: 'price', aggregate } }])),
    ...Object.fromEntries(['year', 'quarter', 'month', 'week', 'day'].map((time) => [`by ${time}`, { mark: 'line', x: { field: 'order_date', time }, y: { measure: 'rows' } }])),
    'a value with quotes': { mark: 'number', y: { measure: 'rows' }, filter: [{ field: 'region', keep: ['O\'Hara "x"'] }] },
    'without some, with blanks': { mark: 'bar', x: { field: 'channel' }, y: { measure: 'rows' }, filter: [{ field: 'region', drop: ['North'] }] },
    'no blanks': { mark: 'bar', x: { field: 'channel' }, y: { measure: 'rows' }, filter: [{ field: 'region', missing: 'drop' }, { field: 'price', min: 6, max: 100 }] },
    'text that contains': { mark: 'number', y: { measure: 'rows' }, filter: [{ field: 'region', contains: 'OR' }] },
  } },
};

/** A sum of whole numbers, which comes as an object that holds more digits than a number can. */
const whole = (v) => { const n = Number(String(v)); if (!Number.isSafeInteger(n)) throw new Error(`Not a whole number: ${v}`); return n; };

/** Ten digits: the last few of a sum depend on the order its rows are added in. */
const plain = (v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(10)) : v instanceof Date ? v.toISOString() : v && typeof v === 'object' ? whole(v) : v);
const rowsOf = (run, sql) => run(sql).map((r) => Object.values(r).map(plain));

function record({ run, select, ctx }, pack, { compile, compileQuery, compileQuestion }, questions) {
  const ok = (r) => { if (!r.ok) throw new Error(r.error); return r; };
  const view = pack.viewName;
  const out = { view: { sql: select }, numbers: {}, charts: {}, questions: {} };
  for (const n of [...ctx.measures, ...pack.kpis(ctx.brief)]) {
    const sql = `SELECT ${n.sql} AS v FROM "${view}"`;
    out.numbers[`${'format' in n ? 'headline' : 'measure'}: ${n.id}`] = { sql, rows: rowsOf(run, sql) };
  }
  for (const c of pack.charts(ctx.brief)) {
    const { shape } = ok(compile(c.spec, ctx));
    const table = c.spec.mark === 'histogram' ? null : ok(compileQuery({ ...c.spec, mark: 'table' }, ctx, view, true));
    out.charts[c.id] = { shape: JSON.parse(JSON.stringify(shape)), ...(table ? { sql: table.sql, rows: rowsOf(run, table.sql) } : {}) };
  }
  for (const [name, q] of Object.entries(questions)) {
    const { sql } = ok(compileQuestion(q, ctx, view));
    const drawn = q.mark === 'number' || q.mark === 'table' ? null : ok(compile(q, ctx)).shape;
    out.questions[name] = { ...(drawn ? { shape: JSON.parse(JSON.stringify(drawn)) } : {}), sql, rows: rowsOf(run, sql) };
  }
  return out;
}

const COMPILERS = Array.from({ length: COMPILER_VERSION }, (_, i) => i + 1);

describe.each(PACKS.flatMap((pack) => COMPILERS.map((version) => ({ pack, version, name: `${pack.id}-${pack.version}.compiler-${version}` }))))('$name', ({ pack, version, name }) => {
  const path = new URL(`./golden/${name}.json`, import.meta.url);
  const { file, questions } = CASES[pack.id] ?? {};
  let now, saved;
  beforeAll(async () => {
    if (!file) throw new Error(`Add cases for the pack "${pack.id}".`);
    now = JSON.parse(JSON.stringify(record(await openData(pack, file), pack, madeBy({ ...madeWith(pack), compiler: version }, PACKS).compiler, questions)));
    if (!existsSync(path)) {
      if (process.env.GOLDEN !== 'write') throw new Error(`No golden file for ${name}. For a new version, write it: GOLDEN=write pnpm vitest run golden`);
      writeFileSync(path, `${JSON.stringify(now, null, 1)}\n`);
    }
    saved = JSON.parse(readFileSync(path, 'utf8'));
  });

  it.each(['view', 'numbers', 'charts', 'questions'])('writes the same SQL and gives the same rows: %s', (part) => {
    expect(now[part], 'Published numbers would change. Undo this, or raise the version: see the top of this file.').toEqual(saved[part]);
  });
});
