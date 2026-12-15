import { describe, expect, it } from 'vitest';
import { clauseWords, columnIn, isTotal, kpiContext, valueWords } from './selectionWords';

describe('selection words', () => {
  it('names the column a predicate reads', () => {
    expect(columnIn(`("grade" IN ('B', 'C'))`)).toBe('grade');
    expect(columnIn(`date_trunc('month', "issue_date") BETWEEN x AND y`)).toBe('issue date');
    expect(columnIn('1 = 1')).toBeNull();
  });

  it('writes picked values, and folds many', () => {
    expect(clauseWords(`"grade" IN ('B', 'C')`, [['B'], ['C']])).toBe('grade B, C');
    expect(clauseWords(`"addr_state" IN (...)`, [['CA'], ['TX'], ['NY'], ['FL'], ['WA']])).toBe('addr state CA, TX, NY, 2 more');
  });

  it('writes a range, smallest first, with months as months', () => {
    expect(clauseWords(`"int_rate" BETWEEN 15 AND 10`, [15, 10])).toBe('int rate 10 to 15');
    expect(clauseWords(`"cohort_month" BETWEEN`, [new Date('2024-01-01T00:00:00Z'), new Date('2024-12-01T00:00:00Z')])).toBe('cohort month Jan 2024 to Dec 2024');
    expect(valueWords(new Date('2024-03-18T00:00:00Z'))).toBe('Mar 18, 2024');
  });

  it('knows a total from a rate or an average', () => {
    expect(isTotal('count(*)')).toBe(true);
    expect(isTotal('sum("loan_amount")')).toBe(true);
    expect(isTotal('sum(CASE WHEN (a) THEN 1 END)')).toBe(true);
    expect(isTotal('sum(default_weight) / nullif(sum(rate_weight), 0) * 100')).toBe(false);
    expect(isTotal('avg("int_rate")')).toBe(false);
  });

  it('compares a headline number with all rows', () => {
    expect(kpiContext('count(*)', 11_769, 56_371)).toEqual({ share: (100 * 11_769) / 56_371 });
    expect(kpiContext('avg(x)', 4.97, 5.58)).toEqual({ change: 4.97 - 5.58 });
    expect(kpiContext('count(*)', 3, 0)).toBeNull();
    expect(kpiContext('avg(x)', null, 5)).toBeNull();
  });
});
