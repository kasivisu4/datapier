// Lay out SQL for reading: each top-level clause on its own line, long column lists one per line,
// AND / OR conditions indented. Only breaks outside quotes and brackets, so subqueries stay intact.
// It only adds and trims whitespace; the query itself is unchanged.

const CLAUSES = ['WITH', 'SELECT', 'FROM', 'WHERE', 'GROUP BY', 'HAVING', 'QUALIFY', 'WINDOW', 'ORDER BY', 'LIMIT', 'OFFSET', 'UNION ALL', 'UNION', 'EXCEPT', 'INTERSECT',
  'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'FULL JOIN', 'CROSS JOIN', 'JOIN'];
const CLAUSE_RE = new RegExp(`^(${CLAUSES.map((c) => c.replace(' ', '\\s+')).join('|')})\\b`, 'i');

/** Split into top-level pieces, tracking quotes and bracket depth. */
function scan(sql: string, at: (i: number, depth: number) => boolean): number[] {
  const cuts: number[] = [];
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && at(i, depth)) cuts.push(i);
  }
  return cuts;
}

const splitAt = (s: string, cuts: number[]) => [0, ...cuts, s.length].slice(0, -1).map((c, i, a) => s.slice(c, [...a.slice(1), s.length][i]));

export function formatSql(input: string): string {
  const sql = input.replace(/\s+/g, ' ').trim().replace(/;$/, '');
  const prevWordBoundary = (i: number) => i === 0 || /\s/.test(sql[i - 1]);
  const clauses = splitAt(sql, scan(sql, (i) => i > 0 && prevWordBoundary(i) && CLAUSE_RE.test(sql.slice(i)))).map((s) => s.trim());
  return clauses.map((clause) => {
    const m = clause.match(CLAUSE_RE)!;
    const head = m ? m[0].replace(/\s+/g, ' ').toUpperCase() : '';
    const body = m ? clause.slice(m[0].length).trim() : clause;
    if (head === 'SELECT' && body.length > 60) {
      const cols = splitAt(body, scan(body, (i) => body[i] === ',')).map((c) => c.replace(/^,/, '').trim());
      return `SELECT\n${cols.map((c) => `  ${c}`).join(',\n')}`;
    }
    if ((head === 'WHERE' || head === 'HAVING') && body.length > 50) {
      const parts = splitAt(body, scan(body, (i) => /\s/.test(body[i - 1] ?? ' ') && /^(AND|OR)\b/i.test(body.slice(i)))).map((p) => p.trim());
      return `${head} ${parts[0]}${parts.slice(1).map((p) => `\n  ${p}`).join('')}`;
    }
    return m ? `${head} ${body}`.trim() : clause;
  }).join('\n');
}
