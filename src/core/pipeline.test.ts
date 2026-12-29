import { describe, expect, it } from 'vitest';
import { commonType, compilePipeline, goldName, PIPELINE_COMPILER, PipelineError, readPipeline, sourceId, stepWarning, withColumns, type CleanStep, type GoldStep, type Pipeline, type Source } from './pipeline';

const AT = '2026-12-28T10:00:00.000Z', by = { by: 'user' as const, reason: '' };
const source = (id: string, columns: Record<string, string>, personal: string[] = []): Source => ({ id, name: `${id}.csv`, pulled: { from: 'file', at: AT }, columns: Object.entries(columns).map(([name, type]) => ({ name, type, ...(personal.includes(name) ? { personal: true as const } : {}) })) });
const orders = source('orders', { id: 'BIGINT', buyer: 'BIGINT', amount: 'DOUBLE' });
const buyers = source('buyers', { buyer: 'BIGINT', email: 'VARCHAR', city: 'VARCHAR' }, ['email']);
const lookup = { ...by, id: 'look', op: 'lookup' as const, to: 'buyers', on: [{ left: 'buyer', right: 'buyer' }], expect: 'many-to-one' as const };
const make = (sources: Source[], steps: GoldStep[] = [], silver: Record<string, CleanStep[]> = {}): Pipeline => ({
  v: 1, compiler: PIPELINE_COMPILER, request: '', sources, silver: Object.entries(silver).map(([id, list]) => ({ id: `silver_${id}`, source: id, steps: list })), gold: { grain: [], from: sources[0].id, steps, columns: [] },
});
const step = (x: object, id = 's1') => ({ ...by, id, ...x }) as CleanStep;

describe('Compiling a pipeline', () => {
  it('gives the same SQL every time, with names and values quoted', () => {
    const p = make([orders, buyers], [lookup], { buyers: [step({ op: 'mapValues', column: 'city', map: [{ from: "O'Fallon", to: 'x"y' }] }), step({ op: 'rename', column: 'city', to: 'home "city"' }, 's2')] });
    const all = compilePipeline(p);
    expect(compilePipeline(structuredClone(p))).toEqual(all);
    expect(all.stages.map((x) => x.sql)).toEqual([
      `SELECT "buyer", "email", CASE WHEN ("city" = 'O''Fallon') THEN 'x"y' ELSE "city" END AS "city" FROM "src_buyers"`,
      `SELECT "buyer", "email", "city" AS "home ""city""" FROM "slv_buyers_1"`,
      `SELECT "l"."id" AS "id", "l"."buyer" AS "buyer", "l"."amount" AS "amount", "r"."email" AS "email", "r"."home ""city""" AS "home ""city""" FROM "src_orders" AS "l" LEFT JOIN "slv_buyers_2" AS "r" ON ("l"."buyer" = "r"."buyer")`,
    ]);
  });
  it('a personal column stays marked, whatever it is called later', () => {
    const p = withColumns(make([orders, buyers], [lookup], { buyers: [step({ op: 'rename', column: 'email', to: 'contact' })] }));
    expect(p.gold.columns.find((c) => c.name === 'contact')).toEqual({ name: 'contact', type: 'VARCHAR', personal: true, from: [{ source: 'buyers', column: 'email' }] });
    // A lookup's key was read from both.
    expect(p.gold.columns.find((c) => c.name === 'buyer')!.from).toEqual([{ source: 'orders', column: 'buyer' }, { source: 'buyers', column: 'buyer' }]);
    const unmarked = structuredClone(p);
    delete unmarked.gold.columns.find((c) => c.name === 'contact')!.personal;
    expect(() => readPipeline(unmarked)).toThrow('"contact" isn\'t what the steps make of it');
  });
  it('a personal key on either side marks the column it is matched on', () => {
    const p = withColumns(make([orders, source('buyers', { buyer: 'BIGINT', city: 'VARCHAR' }, ['buyer'])], [lookup]));
    expect(p.gold.columns.find((c) => c.name === 'buyer')!.personal).toBe(true);
  });
  it('columns of another number type are stacked as one that holds both', () => {
    expect([commonType('INTEGER', 'BIGINT'), commonType('BIGINT', 'DOUBLE'), commonType('DATE', 'TIMESTAMP'), commonType('DATE', 'VARCHAR'), commonType('BOOLEAN', 'BOOLEAN')]).toEqual(['BIGINT', 'DOUBLE', 'TIMESTAMP', null, 'BOOLEAN']);
    const p = make([source('a', { n: 'BIGINT' }), source('b', { n: 'DOUBLE' })], [{ ...by, id: 'u', op: 'union', with: ['b'] }]);
    expect(compilePipeline(p).columns[0]).toMatchObject({ type: 'DOUBLE', from: [{ source: 'a', column: 'n' }, { source: 'b', column: 'n' }] });
  });
  it('says what is wrong, and at which step', () => {
    const wrong = (p: Pipeline) => { try { compilePipeline(p); } catch (e) { return [(e as PipelineError).message, (e as PipelineError).step]; } return []; };
    const text = source('buyers', { buyer: 'VARCHAR', city: 'VARCHAR' }), same = source('buyers', { buyer: 'BIGINT', amount: 'DOUBLE' }), upper = source('b', { ID: 'BIGINT' });
    for (const [p, message, at] of [
      [make([orders, text], [lookup]), /"buyer" is BIGINT and "buyer" in buyers.csv is VARCHAR/, 'look'],
      [make([orders, same], [lookup]), /Both have "amount"/, 'look'],
      [make([orders, buyers], [lookup, { ...lookup, id: 'again' }]), /buyers.csv is used twice/, 'again'],
      [make([orders, upper], [{ ...by, id: 'u', op: 'union', with: ['b'] }]), /other capitals/, 'u'],
      [make([orders, source('b', { amount: 'VARCHAR' })], [{ ...by, id: 'u', op: 'union', with: ['b'] }]), /"amount" is DOUBLE in one source and VARCHAR/, 'u'],
      [make([orders], [], { orders: [step({ op: 'dropColumn', column: 'nope' })] }), /has no column "nope"/, 's1'],
      [make([orders], [], { orders: [step({ op: 'rename', column: 'id', to: 'AMOUNT' })] }), /has a column "AMOUNT" already/, 's1'],
      [make([orders], [], { orders: [step({ op: 'sql', sql: 'SELECT * FROM input WHERE random() < 0.5' })] }), /It uses random/, 's1'],
      [make([orders], [], { orders: [step({ op: 'keepRows', filter: { field: 'amount', min: 'many' } })] }), /not a plain number/, 's1'],
    ] as [Pipeline, RegExp, string][]) { const [said, where] = wrong(p); expect(said).toMatch(message); expect(where).toBe(at); }
  });
});

describe('Reading a stored pipeline', () => {
  it('reads one whose keys a database put in another order', () => {
    const p = withColumns(make([orders, buyers], [lookup])), turned = (v: unknown): unknown => (Array.isArray(v) ? v.map(turned) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v);
    expect(readPipeline(turned(p))).toEqual(p);
  });
  it('gives back what was stored, also when the database changed the order of its keys', () => {
    const p = withColumns(make([{ ...orders, origin: { address: 'https://example.com/orders.csv' } }, buyers], [lookup]));
    const turned = (v: unknown): unknown => (Array.isArray(v) ? v.map(turned) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v);
    expect(readPipeline(turned(p))).toEqual(p);
  });
  it('has no place for a password, a key, rows or an unknown step', () => {
    const p = withColumns(make([orders]));
    for (const address of ['https://me:secret@example.com/x.csv', 'https://example.com/x.csv?key=1', 'https://example.com/x#t']) expect(() => readPipeline({ ...p, sources: [{ ...orders, origin: { address } }] })).toThrow('may hold a password or a key');
    expect(() => readPipeline({ ...p, sources: [{ ...orders, password: 'x' }] })).toThrow('unknown field "password"');
    expect(() => readPipeline({ ...p, sources: [{ ...orders, id: 'x; DROP' }] })).toThrow("isn't the id of a source");
    expect(() => readPipeline({ ...p, silver: [{ id: 'a', source: 'orders', steps: [{ ...by, id: 'x', op: 'aggregate' }] }] })).toThrow('op must be one of');
  });
});

it('names sources and what they make', () => {
  expect([sourceId('Loans 2023.csv', []), sourceId('Loans 2023.csv', ['loans_2023']), sourceId('2024.parquet', []), sourceId('été.csv', []), sourceId('數據.csv', [])]).toEqual(['loans_2023', 'loans_2023_2', 'd_2024', 't', 'd']);
  expect([goldName(['a.csv']), goldName(['a.csv', 'b.csv', 'c.csv'])]).toEqual(['a.csv', 'a.csv + 2 more']);
  const r = { id: 'x', op: 'lookup' as const, source: '', says: '', rowsIn: 5, rowsOut: 5 };
  expect([stepWarning(r), stepWarning({ ...r, unmatched: 1 }), stepWarning({ ...r, repeated: 2, extra: 3 })]).toEqual([null, '1 row found no match', '2 keys are there more than once, which would add 3 rows']);
});
