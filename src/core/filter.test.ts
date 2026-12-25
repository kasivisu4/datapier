import { describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from './brief';
import { semanticTypes } from './semantic';
import type { DatasetProfile } from './types';
import { genericPack } from '../domain/generic';
import { checkFilter, describeFilter, filterEnd, filterHash, filterWhere, readsAround, scopeSql, setFilter, type Filter } from './filter';

const profile: DatasetProfile = {
  table: 'raw', fileName: 'models.csv', rows: 2700, fingerprint: 'm',
  columns: [
    { name: 'Domain', type: 'VARCHAR', nullPct: 0, distinct: 151 },
    { name: 'Citations', type: 'DOUBLE', nullPct: 0, distinct: 900 },
    { name: 'Publication date', type: 'DATE', nullPct: 0, distinct: 2000 },
  ],
};
const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(profile) });
const ctx = { brief, fields: semanticTypes(profile) };

describe('Filters', () => {
  it('compiles keep, drop, ranges and missing to SQL with quoted values', () => {
    expect(filterWhere([{ field: 'Domain', keep: ['Language', "O'Neil"] }], ctx)).toBe(`WHERE (CAST("Domain" AS VARCHAR) IN ('Language', 'O''Neil'))`);
    expect(filterWhere([{ field: 'Domain', drop: ['Vision'] }], ctx)).toBe(`WHERE ((CAST("Domain" AS VARCHAR) NOT IN ('Vision') OR "Domain" IS NULL))`);
    expect(filterWhere([{ field: 'Citations', min: 10 }, { field: 'Publication date', min: '2024-01-01', max: '2024-12-31' }], ctx))
      .toBe(`WHERE ("Citations" >= 10) AND ("Publication date" >= CAST('2024-01-01' AS DATE) AND "Publication date" <= CAST('2024-12-31' AS DATE))`);
    expect(filterWhere([{ field: 'Citations', missing: 'drop' }], ctx)).toBe('WHERE ("Citations" IS NOT NULL)');
    expect(filterWhere([], ctx)).toBe('');
  });

  it('refuses filters that do not fit, saying how to fix them', () => {
    const bad = (f: Filter) => () => filterWhere([f], ctx);
    expect(bad({ field: 'Nope', keep: ['a'] })).toThrow('no column "Nope"');
    expect(bad({ field: 'Domain' })).toThrow('needs keep, drop');
    expect(bad({ field: 'Domain', keep: ['a'], drop: ['b'] })).toThrow('one of keep');
    expect(bad({ field: 'Domain', min: 'a' })).toThrow('Use keep or drop');
    expect(bad({ field: 'Domain', drop: ['a'], label: 'Top 5' })).toThrow("can't contain numbers");
  });

  it('keeps one filter per column: setting it again replaces it', () => {
    const one = setFilter([], { field: 'Domain', drop: ['a'] });
    const two = setFilter(one, { field: 'Citations', min: 1 });
    expect(setFilter(two, { field: 'Domain', keep: ['b'] })).toEqual([{ field: 'Domain', keep: ['b'] }, { field: 'Citations', min: 1 }]);
  });

  it('describes a filter in a few words, using its label', () => {
    expect(describeFilter({ role: 'state', drop: ['ME', 'NH', 'MA'], label: 'East coast' }, 'State')).toBe('State: not East coast (3)');
    expect(describeFilter({ field: 'Domain', keep: ['Language', 'Vision', 'Audio', 'Games', 'Robots', 'Maps'] }, 'Domain')).toBe('Domain: Language, Vision, Audio, Games +2');
    expect(describeFilter({ field: 'Citations', min: 10 }, 'Citations')).toBe('Citations: from 10');
  });

  it('groups the figures of a range the same way, whether its ends came as numbers or typed as text', () => {
    expect(describeFilter({ field: 'Amount', min: 10000 }, 'Amount')).toBe('Amount: from 10,000');
    expect(describeFilter({ field: 'Amount', min: '10000' }, 'Amount')).toBe('Amount: from 10,000');
    expect(describeFilter({ field: 'Amount', min: '2500.5', max: 125000 }, 'Amount')).toBe('Amount: 2,500.5 to 125,000');
    expect(describeFilter({ field: 'Amount', max: '-1200' }, 'Amount')).toBe('Amount: up to -1,200');
    expect(filterEnd('2024-01-01')).toBe('2024-01-01');
    expect(filterEnd('10000')).toBe(filterEnd(10000));
  });

  it('never rounds an end, and writes a year as a year', () => {
    expect(describeFilter({ field: 'Rate', min: 0.1256 }, 'Rate')).toBe('Rate: from 0.1256');
    expect(describeFilter({ field: 'Amount', min: 1234567890 }, 'Amount')).toBe('Amount: from 1,234,567,890');
    expect(describeFilter({ field: 'Year', min: 2020, max: '2024' }, 'Year', 'year')).toBe('Year: 2020 to 2024');
  });

  it('gives a model the figures as it can send them back, and refuses a grouped one', () => {
    expect(describeFilter({ field: 'Amount', min: 10000 }, 'Amount', 'exact')).toBe('Amount: from 10000');
    const info = { brief: emptyBrief(), fields: { Amount: { name: 'Amount', type: 'number' as const, distinct: 9 } } };
    expect(() => checkFilter({ field: 'Amount', min: '10,000' }, info)).toThrow('not a plain number');
    for (const min of ['10000', 10000, '-0.5', '1e6']) expect(() => checkFilter({ field: 'Amount', min }, info)).not.toThrow();
  });

  it('hashes filters into short, stable names', () => {
    expect(filterHash('abc')).toBe(filterHash('abc'));
    expect(filterHash('abc')).not.toBe(filterHash('abd'));
  });
});

describe('Answers next to a filtered dashboard', () => {
  it('puts the filtered rows under the view name, keeping the SQL a subquery', () => {
    expect(scopeSql('WITH a AS (SELECT * FROM data) SELECT * FROM a -- note', 'data', 'WHERE (x)'))
      .toBe('WITH "data" AS (SELECT * FROM main."data" WHERE (x)) SELECT * FROM (WITH a AS (SELECT * FROM data) SELECT * FROM a -- note\n) AS answer');
  });
  it('knows SQL that reads around the filters', () => {
    expect(readsAround('SELECT * FROM raw', 'raw')).toBe(true);
    expect(readsAround('SELECT * FROM data JOIN "raw" USING (id)', 'raw')).toBe(true);
    expect(readsAround('SELECT * FROM main.data', 'raw')).toBe(true);
    expect(readsAround("SELECT * FROM data WHERE note = 'from raw'", 'raw')).toBe(false);
    expect(readsAround('SELECT * FROM raw_totals', 'raw')).toBe(false);
  });
});
