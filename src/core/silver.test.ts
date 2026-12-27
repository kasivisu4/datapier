import { describe, expect, it } from 'vitest';
import { changesByItself, silverProblem } from './silver';

const file = [{ name: 'id', type: 'BIGINT' }, { name: 'region', type: 'VARCHAR' }];
describe('A cleaning query', () => {
  it('gives back the file\'s columns, in any order', () => {
    expect(silverProblem(file, [...file].reverse())).toBeNull();
    expect(silverProblem(file, [file[0]])).toMatch(/leaves out "region"/);
    expect(silverProblem(file, [...file, { name: 'x', type: 'INTEGER' }])).toMatch(/adds "x"/);
    expect(silverProblem(file, [file[0], { name: 'region', type: 'DATE' }])).toMatch(/"region" from VARCHAR to DATE/);
    expect(silverProblem(file, [...file, file[0]])).toMatch(/same name/);
  });
  it('gives the same rows each time it runs', () => {
    for (const sql of ['SELECT * FROM raw WHERE Random() < 1', 'SELECT * FROM raw WHERE d < now ()', 'SELECT * FROM raw WHERE d < CURRENT_DATE', 'SELECT * FROM raw TABLESAMPLE 5%', 'SELECT * FROM raw USING SAMPLE 5']) expect(changesByItself(sql), sql).toMatch(/other rows/);
    for (const sql of ["SELECT * FROM raw WHERE region <> 'now()'", 'SELECT * FROM raw WHERE "current_date" > 1 -- today()', 'SELECT * FROM raw WHERE today > 1', 'SELECT CAST(id AS UUID) FROM raw']) expect(changesByItself(sql), sql).toBeNull();
  });
});
