import { describe, expect, it } from 'vitest';
import { packById, pickPack } from '../domain';
import { emptyBrief, reduceBrief } from './brief';
import { columnsOf, formulaWords, measureProblem, measureSql, readMeasure, usedByWords, withShared, type MeasureSpec, type UsedMeasure } from './sharedMeasures';

const late: MeasureSpec = { name: 'Late rate', unit: '%', formula: { top: { aggregate: 'count', where: { column: 'state', is: ['late', "won't come"] } }, per: { aggregate: 'count' } } };
const each: MeasureSpec = { name: 'Paid per customer', unit: 'number', formula: { top: { aggregate: 'sum', column: 'paid' }, per: { aggregate: 'distinct', column: 'customer "id"' } } };
const used: UsedMeasure = { ...late, id: 'm1', revision: 1 };

describe('a shared measure', () => {
  it('writes its own SQL, with every name and value quoted', () => {
    expect(measureSql(late)).toBe(`100.0 * count(*) FILTER (WHERE CAST("state" AS VARCHAR) IN ('late', 'won''t come')) / nullif(count(*), 0)`);
    expect(measureSql(each)).toBe('1.0 * sum("paid") / nullif(count(DISTINCT "customer ""id"""), 0)');
    expect(formulaWords(late)).toBe("Count of rows where state is late or won't come ÷ count of rows");
    expect(formulaWords(each)).toBe('Sum of paid ÷ different values of customer "id"');
  });
  it('is refused with anything beside its formula, or half of one', () => {
    expect(readMeasure({ ...late, name: ' Late rate ', about: '  ' })).toEqual(late);
    for (const bad of [{ ...late, sql: 'SELECT 1' }, { ...late, name: ' ' }, { ...late, formula: { top: { aggregate: 'count' } } }, { ...each, formula: { top: { aggregate: 'sum' } } }]) expect(() => readMeasure(bad)).toThrow();
  });
  it('says why it can\'t be worked out on some data', () => {
    const columns = [{ name: 'state', type: 'VARCHAR' }, { name: 'paid', type: 'VARCHAR' }, { name: 'customer "id"', type: 'INTEGER' }];
    expect(columnsOf(each)).toEqual(['paid', 'customer "id"']);
    expect(measureProblem(late, columns)).toBeNull();
    expect(measureProblem(late, [])).toBe('This data has no “state”.');
    expect(measureProblem(each, columns)).toBe('“paid” isn\'t a number in this data.');
  });
  it('stands beside the pack\'s own measures and headline numbers, only where the Brief uses it', () => {
    const pack = packById('generic'), brief = reduceBrief(emptyBrief(), { type: 'measures', measures: [used], by: 'user' });
    expect(pack.measures(brief).at(-1)).toMatchObject({ id: 'm1', label: 'Late rate', unit: '%' });
    expect(pack.kpis(brief).at(-1)).toMatchObject({ id: 'm1', format: 'pct' });
    expect(pack.measures(emptyBrief()).some((m) => m.id === 'm1')).toBe(false);
    expect(withShared(pack).id).toBe('generic');
    expect(pickPack({ fileName: 'x.csv', rows: 1, columns: [{ name: 'a', type: 'VARCHAR', distinct: 1, nullPct: 0 }], fingerprint: 'f' } as never).id).toBe('generic');
  });
  it('names who uses it', () => {
    expect(usedByWords([])).toBe('No Data Product uses it');
    expect(usedByWords([{ title: 'Orders' }, { title: 'Returns' }])).toBe('2 Data Products use it: “Orders”, “Returns”');
  });
});
