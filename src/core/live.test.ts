import { describe, expect, it } from 'vitest';
import { inlineViews, liveProfileSql, liveType } from './live';

const views = { loans: 'SELECT *, 1 AS one FROM raw', loans_f1: 'SELECT * FROM "loans" WHERE grade = \'A\'' };
const inline = (sql: string) => inlineViews(sql, views, 'SELECT * FROM default.loans', 'raw');

describe('Writing views into a Live query', () => {
  it('writes a view in as a subquery under its own name', () => {
    expect(inline('SELECT count(*) FROM "loans"')).toBe('SELECT count(*) FROM (SELECT *, 1 AS one FROM (SELECT * FROM default.loans) AS "raw") AS "loans"');
  });

  it('follows views that read views, and keeps the raw query as it is', () => {
    expect(inline('SELECT * FROM loans_f1 WHERE x > 1')).toBe(
      'SELECT * FROM (SELECT * FROM (SELECT *, 1 AS one FROM (SELECT * FROM default.loans) AS "raw") AS "loans" WHERE grade = \'A\') AS "loans_f1" WHERE x > 1',
    );
  });

  it('keeps an alias the query gives', () => {
    expect(inline('SELECT a.x FROM "loans" AS a JOIN loans b ON a.x = b.x')).toBe(
      'SELECT a.x FROM (SELECT *, 1 AS one FROM (SELECT * FROM default.loans) AS "raw") AS a JOIN (SELECT *, 1 AS one FROM (SELECT * FROM default.loans) AS "raw") AS b ON a.x = b.x',
    );
  });

  it('leaves tables that are not views, table functions and strings alone', () => {
    expect(inline("SELECT 'FROM loans' AS t FROM events, numbers(3) WHERE s = 'loans'")).toBe("SELECT 'FROM loans' AS t FROM events, numbers(3) WHERE s = 'loans'");
  });

  it("uses the query's own WITH name where it has one, but main.name is always the view", () => {
    const scoped = 'WITH "loans" AS (SELECT * FROM main."loans" WHERE g = 1) SELECT * FROM (SELECT count(*) FROM "loans"\n) AS answer';
    expect(inline(scoped)).toBe(
      'WITH "loans" AS (SELECT * FROM (SELECT *, 1 AS one FROM (SELECT * FROM default.loans) AS "raw") AS "loans" WHERE g = 1) SELECT * FROM (SELECT count(*) FROM "loans"\n) AS answer',
    );
  });

  it('describes a view asked for by name', () => {
    expect(inline('DESCRIBE "loans_f1"')).toMatch(/^DESCRIBE \(SELECT \* FROM \(SELECT \*, 1 AS one/);
    expect(inline('DESCRIBE events')).toBe('DESCRIBE events');
  });
});

describe('ClickHouse types', () => {
  it.each([
    ['Nullable(Int32)', 'INTEGER'], ['UInt64', 'BIGINT'], ['Float64', 'DOUBLE'], ['Decimal(18, 2)', 'DECIMAL(18,2)'],
    ['LowCardinality(String)', 'VARCHAR'], ['Date32', 'DATE'], ["DateTime64(3, 'UTC')", 'TIMESTAMP'], ['Bool', 'BOOLEAN'],
    ["Enum8('a' = 1)", 'VARCHAR'], ['Array(String)', 'VARCHAR'],
  ])('%s reads as %s', (type, name) => expect(liveType(type)).toBe(name));
});

describe('The Live profile', () => {
  it('asks for every column in one query, without min and max where ClickHouse has none', () => {
    const sql = liveProfileSql([{ name: 'amount', type: 'Float64' }, { name: 'tags', type: 'Array(String)' }], '(SELECT 1) AS "raw"');
    expect(sql).toBe('SELECT count() AS n, countIf(isNull("amount")) AS null_0, uniq("amount") AS distinct_0, toString(min("amount")) AS min_0, toString(max("amount")) AS max_0, avg("amount") AS avg_0, countIf(isNull("tags")) AS null_1, uniq("tags") AS distinct_1 FROM (SELECT 1) AS "raw"');
  });
});
