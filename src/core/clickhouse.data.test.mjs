// Rows from ClickHouse, as it sent them (fixtures captured from ClickHouse 26.11), go into DuckDB the way the engine
// moves them: the columns read from the schema alone, then the rows in pieces that are each a whole Arrow stream.
// With CLICKHOUSE_URL (and CLICKHOUSE_USER, CLICKHOUSE_PASSWORD) set, the copy query also runs against that server.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ArrowMessages, COLUMNS_SQL, COPY_SETTINGS, TABLES_SQL, arrowPiece, catalogFrom, chRequest, copySql, describeSql, previewSql, SERVER_INFO_SQL,
} from './clickhouse';
import { storedType } from './dataFormat';

const require = createRequire(import.meta.url);
const fixture = (name) => new Uint8Array(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url)));
let con, run;
beforeAll(async () => {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const bundle = { mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-base.wasm'), mainWorker: '' };
  const db = await duckdb.createDuckDB({ base: bundle, mvp: bundle }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  db.open({});
  con = db.connect();
  run = (sql) => con.query(sql).toArray().map((r) => r.toJSON());
});

/** What the engine does with a stream: columns from the schema, then one piece per batch. */
function load(stream, table) {
  const messages = new ArrowMessages().push(stream);
  const schema = messages.find((m) => m.kind === 'schema').bytes;
  con.insertArrowFromIPCStream(arrowPiece(schema, []), { name: `${table}_columns`, create: true });
  const columns = run(`DESCRIBE ${table}_columns`).map((c) => `"${c.column_name}" ${storedType(c.column_type)}`);
  run(`DROP TABLE ${table}_columns`);
  run(`CREATE OR REPLACE TABLE ${table} (${columns.join(', ')})`);
  for (const m of messages.filter((x) => x.kind === 'batch')) con.insertArrowFromIPCStream(arrowPiece(schema, [m.bytes]), { name: table, create: false });
}

it('loads loans in pieces, with every row and type', () => {
  load(fixture('clickhouse-loans.arrow'), 'raw');
  expect(run('SELECT count(*)::INTEGER AS n, count(DISTINCT loan_id)::INTEGER AS ids FROM raw')[0]).toEqual({ n: 120, ids: 120 });
  const types = Object.fromEntries(run('DESCRIBE raw').map((c) => [c.column_name, c.column_type]));
  expect(types).toMatchObject({ loan_id: 'VARCHAR', issue_date: 'DATE', loan_amount: 'BIGINT', int_rate: 'DOUBLE', grade: 'VARCHAR' });
});

it('stores the types the copy query converts as text, dates with times and numbers', () => {
  load(fixture('clickhouse-types.arrow'), 'odd');
  const types = Object.fromEntries(run('DESCRIBE odd').map((c) => [c.column_name, c.column_type]));
  expect(types).toEqual({
    s: 'VARCHAR', lc: 'VARCHAR', d: 'TIMESTAMP', d64: 'TIMESTAMP', u: 'UUID', dec: 'DECIMAL(18,4)', e: 'VARCHAR', arr: 'VARCHAR',
    m: 'VARCHAR', b: 'BOOLEAN', f32: 'FLOAT', u64: 'UBIGINT', i128: 'VARCHAR', ip: 'VARCHAR', fs: 'VARCHAR',
  });
  const rows = run(`SELECT s, lc, strftime(d, '%Y-%m-%d %H:%M:%S') AS d, e, arr, i128, ip, fs, CAST(dec AS DOUBLE) AS dec FROM odd ORDER BY lc`);
  expect(rows[0]).toMatchObject({ s: 'héllo', lc: 'x', e: 'b', arr: '[1,2]', i128: '5', ip: '1.2.3.4', fs: 'abc', dec: 1.2345 });
  expect(rows[1]).toEqual({ s: null, lc: 'y', d: '2024-01-01 00:00:00', e: 'a', arr: '[]', i128: '-1', ip: '0.0.0.0', fs: 'xyz', dec: 2 });
});

const server = process.env.CLICKHOUSE_URL;
describe.skipIf(!server)('against a real ClickHouse', () => {
  const address = { url: server, user: process.env.CLICKHOUSE_USER ?? 'default', database: '' };
  const password = process.env.CLICKHOUSE_PASSWORD ?? '';
  const send = async (sql, readonly, settings) => {
    const { url, init } = chRequest(address, password, sql, { readonly, settings });
    const res = await fetch(url, init);
    if (!res.ok) throw new Error(await res.text());
    return res;
  };

  it('copies a query the way the app does, read-only', async () => {
    const [info] = (await (await send(SERVER_INFO_SQL, null)).json()).data;
    const body = 'SELECT number AS n, toString(number) AS s, now() AS t, toIPv4(number) AS ip FROM numbers(200000)';
    const columns = (await (await send(describeSql(body), info.readonly)).json()).data;
    const stream = new Uint8Array(await (await send(copySql(columns, body, 150000), info.readonly, COPY_SETTINGS)).arrayBuffer());
    load(stream, 'live');
    expect(run('SELECT count(*)::INTEGER AS n, max(n)::INTEGER AS top FROM live')[0]).toEqual({ n: 150000, top: 149999 });
    expect(run('DESCRIBE live').map((c) => c.column_type)).toEqual(['UBIGINT', 'VARCHAR', 'TIMESTAMP', 'VARCHAR']);
    if (info.readonly === 0) await expect(send('CREATE TABLE datapier_should_not_exist (a Int8) ENGINE = Memory', 0)).rejects.toThrow('READONLY');
  });

  it('lists tables and columns, and previews a query, as a user of any read-only level', async () => {
    const users = [[address.user, password], ...(process.env.CLICKHOUSE_RO1_USER ? [[process.env.CLICKHOUSE_RO1_USER, process.env.CLICKHOUSE_RO1_PASSWORD ?? '']] : [])];
    for (const [user, pw] of users) {
      const as = { ...address, user };
      const ask = async (sql, readonly) => {
        const { url, init } = chRequest(as, pw, sql, { readonly });
        const res = await fetch(url, init);
        if (!res.ok) throw new Error(`${user}: ${await res.text()}`);
        return res.json();
      };
      const [info] = (await ask(SERVER_INFO_SQL, null)).data;
      const tables = catalogFrom((await ask(TABLES_SQL, info.readonly)).data, (await ask(COLUMNS_SQL, info.readonly)).data);
      expect(tables.some((t) => t.database === 'system')).toBe(false);
      const one = tables.find((t) => t.columns.length && t.rows !== null);
      if (one) expect(typeof one.rows).toBe('number');
      const shown = await ask(previewSql('SELECT number AS n, toString(number) AS s FROM numbers(1000)'), info.readonly);
      expect(shown.meta.map((c) => c.name)).toEqual(['n', 's']);
      expect(shown.data).toHaveLength(100);
      expect(shown.data[99].map(String)).toEqual(['99', '99']);
    }
  });
});
