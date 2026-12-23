import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ArrowMessages, aboutTable, arrowPiece, basicAuth, catalogFrom, chError, chRequest, copyColumn, copyName, copySql, previewSql,
  queryBody, searchCatalog, serverUrl, tableQuery,
} from './clickhouse';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url)));
const address = { url: 'https://ch.example.com:8443', user: 'analyst', database: '' };

describe('serverUrl', () => {
  it('tidies an address to its origin', () => {
    expect(serverUrl('https://ch.example.com:8443/')).toBe('https://ch.example.com:8443');
    expect(serverUrl('  https://ch.example.com:8443/play?x=1 ')).toBe('https://ch.example.com:8443');
    expect(serverUrl('ch.example.com:8443')).toBe('https://ch.example.com:8443');
    expect(serverUrl('localhost:8123')).toBe('http://localhost:8123');
    expect(serverUrl('127.0.0.1:8123')).toBe('http://127.0.0.1:8123');
  });

  it('drops a sign-in written into the address', () => {
    expect(serverUrl('https://me:secret@ch.example.com')).toBe('https://ch.example.com');
  });

  it("says when a browser can't reach it", () => {
    expect(() => serverUrl('')).toThrow('Give the address');
    expect(() => serverUrl('http://ch.example.com:8123')).toThrow('Browsers block http://');
    expect(serverUrl('http://ch.example.com:8123', 'http:')).toBe('http://ch.example.com:8123');
    expect(serverUrl('http://localhost:8123')).toBe('http://localhost:8123');
    expect(() => serverUrl('ftp://ch.example.com')).toThrow('https://');
    expect(() => serverUrl('not a server')).toThrow("isn't an address");
  });
});

describe('chRequest', () => {
  it('signs in with Basic, in UTF-8', () => {
    expect(basicAuth('analyst', 'pw')).toBe(`Basic ${btoa('analyst:pw')}`);
    expect(atob(basicAuth('ü', 'pä§').slice(6))).toBe('Ã¼:pÃ¤Â§');
  });

  it('asks a user who may write to refuse changes, last', () => {
    const { url, init } = chRequest({ ...address, database: 'risk' }, 'pw', 'SELECT 1', { readonly: 0, settings: { output_format_arrow_compression_method: 'none' } });
    expect(url).toBe('https://ch.example.com:8443/?database=risk&output_format_arrow_compression_method=none&readonly=1');
    expect(init).toMatchObject({ method: 'POST', body: 'SELECT 1' });
    expect((init.headers as Record<string, string>).Authorization).toBe(basicAuth('analyst', 'pw'));
  });

  it("leaves readonly to a user who is read-only already, or not known yet", () => {
    expect(chRequest(address, 'pw', 'SELECT 1', { readonly: 2 }).url).toBe('https://ch.example.com:8443/');
    expect(chRequest(address, 'pw', 'SELECT 1', { readonly: 1 }).url).toBe('https://ch.example.com:8443/');
    expect(chRequest(address, 'pw', 'SELECT 1', { readonly: null }).url).toBe('https://ch.example.com:8443/');
  });

  it('never puts the password in the address', () => {
    const { url } = chRequest(address, 'hunter2', 'SELECT 1', { readonly: 0 });
    expect(url).not.toContain('hunter2');
  });
});

describe('chError', () => {
  const said = (code: number, text: string, name: string) => `Code: ${code}. DB::Exception: ${text}. (${name}) (version 26.11.20.21 (official build))\n`;

  it('says what went wrong, in words', () => {
    expect(chError(516, said(516, 'analyst: Authentication failed: password is incorrect, or there is no user with such name', 'AUTHENTICATION_FAILED')))
      .toBe("ClickHouse didn't accept this user and password.");
    expect(chError(500, said(164, "Cannot modify 'output_format_arrow_compression_method' setting in readonly mode", 'READONLY')))
      .toContain('readonly=2');
    expect(chError(500, said(164, 'analyst: Cannot execute query in readonly mode', 'READONLY')))
      .toBe('ClickHouse refused, because DataPier only reads: analyst: Cannot execute query in readonly mode.');
    expect(chError(404, said(60, 'Unknown table expression identifier \'nope\' in scope SELECT * FROM nope', 'UNKNOWN_TABLE')))
      .toBe("ClickHouse says: Unknown table expression identifier 'nope' in scope SELECT * FROM nope.");
    expect(chError(502, '')).toBe('ClickHouse answered 502 with no reason.');
    expect(chError(502, 'Bad gateway')).toBe('ClickHouse says: Bad gateway');
  });
});

describe('the copy query', () => {
  it('keeps the query as written, without its last semicolons', () => {
    expect(queryBody('  SELECT 1;; \n')).toBe('SELECT 1');
    expect(() => queryBody(' ; ')).toThrow('Write a query');
  });

  it('sends each type the way the browser can store it', () => {
    expect(copyColumn('a', 'String')).toBe('`a`');
    expect(copyColumn('a', 'LowCardinality(Nullable(String))')).toBe('`a`');
    expect(copyColumn('a', 'Nullable(Int64)')).toBe('`a`');
    expect(copyColumn('a', 'Decimal(18, 4)')).toBe('`a`');
    expect(copyColumn('a', 'DateTime64(3, \'Asia/Kolkata\')')).toBe('`a`');
    expect(copyColumn('a', 'DateTime')).toBe('toDateTime64(`a`, 0) AS `a`');
    expect(copyColumn('a', "Nullable(DateTime('UTC'))")).toBe('toDateTime64(`a`, 0) AS `a`');
    expect(copyColumn('a', 'Decimal(76, 2)')).toBe('toString(`a`) AS `a`');
    expect(copyColumn('a', "Enum8('a' = 1, 'b' = 2)")).toBe('toString(`a`) AS `a`');
    expect(copyColumn('a', 'Int128')).toBe('toString(`a`) AS `a`');
    expect(copyColumn('a', 'IPv4')).toBe('toString(`a`) AS `a`');
    expect(copyColumn('a', 'BFloat16')).toBe('toFloat32(`a`) AS `a`');
    expect(copyColumn('it`s \\ odd', 'String')).toBe('`it\\`s \\\\ odd`');
  });

  it('wraps the query, so a comment on its last line ends there', () => {
    expect(copySql([{ name: 'x', type: 'Int64' }], 'SELECT x FROM t -- note', 1e6))
      .toBe('SELECT `x` FROM (\nSELECT x FROM t -- note\n) LIMIT 1000000 FORMAT ArrowStream');
  });

  it("names the dataset after its table, never the server", () => {
    expect(copyName('SELECT * FROM risk.loans WHERE x')).toBe('ClickHouse risk.loans');
    expect(copyName('select a from `my table`')).toBe('ClickHouse my table');
    expect(copyName('SELECT 1')).toBe('ClickHouse query');
    expect(copyName('SELECT * FROM (SELECT 1)')).toBe('ClickHouse query');
  });
});

describe('ArrowMessages', () => {
  // 120 loans from ClickHouse, 50 rows a batch: the schema, three batches, the end.
  const stream = fixture('clickhouse-loans.arrow');

  it('cuts a stream into whole messages', () => {
    const split = new ArrowMessages();
    const messages = split.push(stream);
    split.finish();
    expect(messages.map((m) => m.kind)).toEqual(['schema', 'batch', 'batch', 'batch', 'end']);
    expect(messages.reduce((n, m) => n + m.bytes.length, 0)).toBe(stream.length);
  });

  it('gives the same messages whatever size the pieces arrive in', () => {
    const whole = new ArrowMessages().push(stream).map((m) => m.bytes);
    for (const size of [1, 7, 8, 9, 1000]) {
      const split = new ArrowMessages();
      const got: Uint8Array[] = [];
      for (let at = 0; at < stream.length; at += size) got.push(...split.push(stream.slice(at, at + size)).map((m) => m.bytes));
      split.finish();
      expect(got).toEqual(whole);
    }
  });

  it('says when the stream stops early, or is not Arrow', () => {
    const split = new ArrowMessages();
    split.push(stream.slice(0, stream.length - 20));
    expect(() => split.finish()).toThrow('stopped arriving');
    expect(() => new ArrowMessages().push(new TextEncoder().encode('Code: 60. DB::Exception: nope'))).toThrow('Arrow format');
  });

  it('makes pieces that are whole streams', () => {
    const [schema, first] = new ArrowMessages().push(stream);
    const piece = arrowPiece(schema.bytes, [first.bytes]);
    const again = new ArrowMessages().push(piece);
    expect(again.map((m) => m.kind)).toEqual(['schema', 'batch', 'end']);
  });
});

describe('the explorer', () => {
  const tables = catalogFrom(
    [
      { database: 'default', name: 'events', engine: 'MergeTree', rows: '56371', bytes: '4213000' },
      { database: 'default', name: 'by_day', engine: 'View', rows: null, bytes: null },
      { database: 'sales', name: 'orders 2024', engine: 'MergeTree', rows: '1', bytes: '800' },
    ],
    [
      { database: 'default', table: 'events', name: 'id', type: 'String' },
      { database: 'default', table: 'events', name: 'amount', type: 'Float64' },
      { database: 'sales', table: 'orders 2024', name: 'amount_due', type: 'Decimal(18, 2)' },
    ],
  );

  it('gives each table its columns, and numbers where ClickHouse keeps them', () => {
    expect(tables[0]).toEqual({
      database: 'default', name: 'events', engine: 'MergeTree', rows: 56371, bytes: 4213000,
      columns: [{ name: 'id', type: 'String' }, { name: 'amount', type: 'Float64' }],
    });
    expect(tables[1]).toMatchObject({ rows: null, bytes: null, columns: [] });
  });

  it('finds a database, a table or a column, in any case', () => {
    const names = (text: string) => searchCatalog(tables, text).map((f) => `${f.table.name}:${f.columns.join(',')}`);
    expect(names('')).toEqual(['events:', 'by_day:', 'orders 2024:']);
    expect(names('SALES')).toEqual(['orders 2024:']);
    expect(names('day')).toEqual(['by_day:']);
    expect(names('amount')).toEqual(['events:amount', 'orders 2024:amount_due']);
    expect(names('nothing')).toEqual([]);
  });

  it('writes the query for a table, quoting names that need it', () => {
    expect(tableQuery(tables[0])).toBe('SELECT * FROM default.events');
    expect(tableQuery(tables[2])).toBe('SELECT * FROM sales.`orders 2024`');
    expect(tableQuery({ database: 'a`b', name: 'x' })).toBe('SELECT * FROM `a\\`b`.x');
  });

  it('says what a table holds in a few words', () => {
    expect(aboutTable(tables[0])).toBe('56,371 rows · 4.2 MB');
    expect(aboutTable(tables[1])).toBe('view');
    expect(aboutTable(tables[2])).toBe('1 row · 800 B');
    expect(aboutTable({ rows: 0, bytes: 12_500_000_000, engine: 'MergeTree' })).toBe('0 rows · 13 GB');
  });

  it('previews at most 100 rows, with a comment on the last line kept to it', () => {
    expect(previewSql('SELECT 1 -- note')).toBe('SELECT * FROM (\nSELECT 1 -- note\n) LIMIT 100 FORMAT JSONCompact');
  });
});
