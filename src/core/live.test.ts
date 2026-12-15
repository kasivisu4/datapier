import { describe, expect, it } from 'vitest';
import { liveProfileSql, liveType, maskSql, nullableCasts, outsideCalls, withViews } from './live';

const views = { loans: 'SELECT *, 1 AS one FROM raw' };
const live = (sql: string) => withViews(sql, views, 'SELECT * FROM default.loans', 'raw');
const ctes = 'WITH "raw" AS (\nSELECT * FROM default.loans\n),\n"loans" AS (\nSELECT *, 1 AS one FROM raw\n)';

describe('A Live query under its views', () => {
  it('runs the query under a WITH that defines the raw query and every view', () => {
    expect(live('SELECT count(*) FROM "loans";')).toBe(`${ctes}\nSELECT * FROM (\nSELECT count(*) FROM "loans"\n)`);
  });

  it('reads main.name as the view, and leaves other schemas and strings alone', () => {
    expect(live("SELECT 'main.loans' FROM main.\"loans\", main.events")).toBe(`${ctes}\nSELECT * FROM (\nSELECT 'main.loans' FROM "loans", main.events\n)`);
  });

  it('describes a view by name, or a query', () => {
    expect(live('DESCRIBE "loans"')).toBe(`DESCRIBE (${ctes}\nSELECT * FROM "loans")`);
    expect(live('DESC SELECT 1 FROM loans')).toBe(`DESCRIBE (${ctes}\nSELECT * FROM (\nSELECT 1 FROM loans\n))`);
  });

  it('ends the query on its own line, so a last comment does not swallow the bracket', () => {
    expect(live('SELECT 1 -- done')).toMatch(/-- done\n\)$/);
  });

  it('sets strings and comments aside, quotes in comments and backslashes in strings too', () => {
    const { text, put } = maskSql("SELECT 'a\\'b' -- it's\nFROM x /* don't */");
    expect(text).not.toMatch(/'|don|it/);
    expect(put(text)).toBe("SELECT 'a\\'b' -- it's\nFROM x /* don't */");
  });
});

describe('Casts that keep NULL', () => {
  it.each([
    ['CAST(a AS VARCHAR)', 'CAST(a AS Nullable(VARCHAR))'],
    ['lower(CAST(CAST(x AS DATE) AS VARCHAR))', 'lower(CAST(CAST(x AS Nullable(DATE)) AS Nullable(VARCHAR)))'],
    ['CAST(x AS DECIMAL(18, 2))', 'CAST(x AS Nullable(DECIMAL(18, 2)))'],
    ['CAST(NULL AS Nullable(Date32))', 'CAST(NULL AS Nullable(Date32))'],
    ['CAST(y AS Array(String))', 'CAST(y AS Array(String))'],
    ['TRY_CAST(t AS Date32)', 'TRY_CAST(t AS Date32)'],
  ])('%s becomes %s', (sql, out) => expect(nullableCasts(sql)).toBe(out));

  it('reaches the views and the query, not the dataset\'s own query', () => {
    const sql = withViews('SELECT CAST(s AS VARCHAR) FROM v', { v: 'SELECT CAST(t AS DATE) AS d FROM raw' }, 'SELECT CAST(q AS String) AS q FROM t', 'raw');
    expect(sql).toContain('SELECT CAST(q AS String) AS q FROM t');
    expect(sql).toContain('CAST(t AS Nullable(DATE))');
    expect(sql).toContain('CAST(s AS Nullable(VARCHAR))');
  });
});

describe('Table functions that reach past the server', () => {
  const known = ['url', 's3', 'remote', 'file', 'numbers', 'values', 'merge'];
  it('finds them, in any quoting, but not in strings or comments, and lets the harmless ones through', () => {
    expect(outsideCalls("SELECT * FROM url('http://x/leak', CSV) -- url(", known)).toEqual(['url']);
    expect(outsideCalls('SELECT * FROM `s3`(\'b\'), Remote (\'h\', db.t)', known)).toEqual(['s3', 'Remote']);
    expect(outsideCalls("SELECT 'url(x)' FROM numbers(10), values('a Int8', 1) /* file( */", known)).toEqual([]);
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
    expect(sql).toBe('SELECT count() AS n, countIf(isNull("amount")) AS null_0, uniq("amount") AS distinct_0, toString(min("amount")) AS min_0, toString(max("amount")) AS max_0, avg(toFloat64("amount")) AS avg_0, countIf(isNull("tags")) AS null_1, uniq("tags") AS distinct_1 FROM (SELECT 1) AS "raw"');
  });
});
