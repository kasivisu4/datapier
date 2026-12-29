import { describe, expect, it } from 'vitest';
import { checkContract, contractWords, readContract, repeatedSql, suggestContract, type Contract, type ContractFacts } from './contract';
import { blocks } from './flags';

const contract: Contract = {
  columns: [{ name: 'ticket_id', kind: 'text', missing: 0 }, { name: 'opened', kind: 'date' }, { name: 'hours', kind: 'number', missing: 10 }],
  key: ['ticket_id'], rows: { min: 100, max: 1000 }, fresh: { days: 7, column: 'opened' },
};
const good: ContractFacts = {
  columns: [{ name: 'ticket_id', type: 'VARCHAR', nullPct: 0 }, { name: 'opened', type: 'DATE', nullPct: 40 }, { name: 'hours', type: 'DECIMAL(18,3)', nullPct: 10 }],
  rows: 180, repeated: 0, newest: '2026-12-20', now: '2026-12-27T10:00:00.000Z',
};
const found = (change: Partial<ContractFacts>, c = contract) => checkContract(c, { ...good, ...change }).map((f) => [f.item, f.title]);

describe('a data contract', () => {
  it('finds nothing in data that keeps it, at its very limits', () => expect(found({})).toEqual([]));
  it('finds each break, once, as an error that blocks', () => {
    expect(found({ columns: good.columns.slice(1) })).toEqual([['column ticket_id', 'Contract: “ticket_id” is missing']]);
    expect(found({ columns: good.columns.map((c) => (c.name === 'hours' ? { ...c, type: 'VARCHAR' } : c)) })).toEqual([['column hours', 'Contract: “hours” is text']]);
    expect(found({ columns: good.columns.map((c) => (c.name === 'hours' ? { ...c, nullPct: 10.1 } : c)) })).toEqual([['missing hours', 'Contract: “hours” has too many missing values']]);
    expect(found({ repeated: 5 })).toEqual([['key', 'Contract: 5 rows don\'t have a “ticket_id” of their own']]);
    expect(found({ rows: 99 })).toEqual([['rows', 'Contract: the data has only 99 rows']]);
    expect(found({ rows: 1001 })).toEqual([['rows', 'Contract: the data has 1,001 rows']]);
    expect(found({ newest: '2026-12-19' })).toEqual([['fresh', 'Contract: the data is out of date']]);
    expect(found({ newest: null })).toEqual([['fresh', 'Contract: the data is out of date']]);
    for (const f of checkContract(contract, { ...good, rows: 1 })) expect(blocks({ ...f, status: 'open', source: 'check' })).toBe(true);
  });
  it('says no value or statistic of a column', () => {
    const text = JSON.stringify(checkContract(contract, { ...good, columns: good.columns.map((c) => ({ ...c, nullPct: 63.2 })), newest: '2024-02-03' }));
    expect(text).not.toMatch(/63|2024/);
  });
  it('is refused with anything else in it, or when it contradicts itself', () => {
    expect(readContract(contract)).toEqual(contract);
    for (const bad of [{ ...contract, sample: ['a'] }, { ...contract, key: ['other'] }, { ...contract, key: [] }, { ...contract, rows: {} }, { ...contract, rows: { min: 5, max: 1 } }, { ...contract, fresh: { days: 1, column: 'hours' } }, { columns: [] }, { columns: [contract.columns[0], contract.columns[0]] }]) expect(() => readContract(bad), JSON.stringify(bad)).toThrow();
  });
  it('is suggested from the data: kinds, what is missing, an ID that is unique, and half the rows', () => {
    const profile = { rows: 180, columns: [{ name: 'ticket_id', type: 'VARCHAR', nullPct: 0, distinct: 180 }, { name: 'hours', type: 'DOUBLE', nullPct: 2.2, distinct: 180 }] };
    const made = suggestContract(profile);
    expect(made).toEqual({ columns: [{ name: 'ticket_id', kind: 'text', missing: 0 }, { name: 'hours', kind: 'number', missing: 8 }], key: ['ticket_id'], rows: { min: 90 } });
    expect(readContract(made)).toEqual(made);
    expect(contractWords(made)).toEqual(['2 columns of the same kind, 1 with nothing missing', '“ticket_id” is different on every row', 'At least 90 rows']);
    // An estimate can't say that an ID is unique.
    expect(suggestContract({ rows: 200_000, columns: [{ ...profile.columns[0], distinct: 200_000, approx: true }] }).key).toBeUndefined();
  });
  it('counts rows without a key of their own', () => expect(repeatedSql(['a', 'b'], 'raw')).toBe('SELECT (SELECT count(*) FROM raw) - (SELECT count(*) FROM (SELECT DISTINCT "a", "b" FROM raw WHERE "a" IS NOT NULL AND "b" IS NOT NULL) AS k) AS n'));
});
