// A Live dataset whose query reads a server table named like one of DataPier's views (`select * from events`), through
// the real engine. Runs when CLICKHOUSE_URL (and CLICKHOUSE_USER, CLICKHOUSE_PASSWORD) is set, e.g. the Docker
// server in docs/c1-clickhouse-findings.md; the user must be able to create a table.
import { beforeAll, describe, expect, it } from 'vitest';

const server = process.env.CLICKHOUSE_URL;
const user = process.env.CLICKHOUSE_USER ?? 'default';
const password = process.env.CLICKHOUSE_PASSWORD ?? '';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

async function write(sql) {
  const res = await fetch(server, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` }, body: sql });
  if (!res.ok) throw new Error(await res.text());
}

describe.runIf(server)('A Live query that reads a table named like a view', () => {
  let E;
  beforeAll(async () => {
    for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(globalThis, k, { value: memory(), configurable: true });
    Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
    await write('CREATE DATABASE IF NOT EXISTS datapier_test');
    await write('CREATE OR REPLACE TABLE datapier_test.events (id String, grade String) ENGINE = Memory');
    await write("INSERT INTO datapier_test.events VALUES ('a', 'A'), ('b', 'B'), ('c', 'A')");
    const connection = await import('../app/connection');
    E = await import('./duckdb');
    await connection.connect({ url: server, user, database: 'datapier_test', remember: false }, password);
    E.useLive(await E.liveBody("select * from events where grade = 'A'"));
    await E.applyView('events', 'SELECT *, 1 AS one FROM raw');
  });

  it('reads the server table in the dataset, and the view everywhere else', async () => {
    expect(Number((await E.query('SELECT count(*) AS n FROM raw'))[0].n)).toBe(2);
    expect((await E.query('SELECT count(*) AS n, sum(one) AS s FROM events')).map((r) => [Number(r.n), Number(r.s)])).toEqual([[2, 2]]);
    expect(Number((await E.query('SELECT count(*) AS n FROM raw r JOIN events l ON r.id = l.id'))[0].n)).toBe(2);
  });
});
