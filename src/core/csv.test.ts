import { describe, expect, it } from 'vitest';
import { fileNameOf, namedIn, toCsv } from './csv';

describe('CSV export', () => {
  it('quotes what needs it, and leaves numbers as they are', () => {
    expect(toCsv(['a', 'b'], [{ a: 'x,y', b: -3.5 }, { a: 'say "hi"\nthere', b: null }])).toBe('a,b\r\n"x,y",-3.5\r\n"say ""hi""\nthere",\r\n');
  });
  it('never lets text from the data run as a formula', () => {
    for (const text of ['=1+1', '+1', '-1', '@SUM(A1)']) expect(toCsv(['a'], [{ a: text }])).toContain(`'${text}`);
    expect(toCsv(['=x'], [])).toBe("'=x\r\n");
  });
  it('names a file after a title', () => {
    expect(fileNameOf('Default rate by grade (%)', 'csv')).toBe('Default-rate-by-grade.csv');
    expect(fileNameOf('***', 'png')).toBe('datapier.png');
  });
  it('finds the columns a query names, and no part of a longer name', () => {
    const sql = 'SELECT "Email", count(*) FROM v WHERE note = \'phone\' GROUP BY 1';
    expect(namedIn(sql, ['email', 'phone', 'mail'])).toEqual(['email']);
  });
});
