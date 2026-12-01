import { describe, expect, it } from 'vitest';
import { formatSql } from './sqlFormat';

describe('SQL layout', () => {
  it('puts each top-level clause on its own line', () => {
    expect(formatSql("select avg(Citations) as avg_citations from data where Domain = 'Speech'")).toBe(
      "SELECT avg(Citations) as avg_citations\nFROM data\nWHERE Domain = 'Speech'",
    );
  });

  it('leaves subqueries and quoted text alone', () => {
    const sql = "SELECT * FROM data WHERE Domain IN (SELECT Domain FROM data GROUP BY Domain) AND note = 'from where'";
    const out = formatSql(sql);
    expect(out.split('\n')).toEqual([
      'SELECT *', 'FROM data', 'WHERE Domain IN (SELECT Domain FROM data GROUP BY Domain)', "  AND note = 'from where'",
    ]);
    expect(out).toContain('(SELECT Domain FROM data GROUP BY Domain)');
    expect(out).toContain("'from where'");
  });

  it('lists long column lists one per line and indents long conditions', () => {
    const out = formatSql('SELECT Domain, count(*) AS models, avg(Citations) AS avg_citations, max(Citations) AS top FROM data WHERE Citations IS NOT NULL AND Domain IS NOT NULL AND Parameters > 1000000 GROUP BY 1 ORDER BY 2 DESC LIMIT 10');
    expect(out).toBe([
      'SELECT', '  Domain,', '  count(*) AS models,', '  avg(Citations) AS avg_citations,', '  max(Citations) AS top',
      'FROM data',
      'WHERE Citations IS NOT NULL', '  AND Domain IS NOT NULL', '  AND Parameters > 1000000',
      'GROUP BY 1', 'ORDER BY 2 DESC', 'LIMIT 10',
    ].join('\n'));
  });

  it('changes only whitespace', () => {
    const sql = "WITH t AS (SELECT 1 AS x) SELECT x FROM t ORDER BY x";
    expect(formatSql(sql).replace(/\s+/g, ' ')).toBe(sql);
  });
});
