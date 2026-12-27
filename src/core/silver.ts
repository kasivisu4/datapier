// The cleaning query: one SELECT someone writes between the file and the definitions, such as to drop test orders. What it
// gives is called Silver. It has to give back the file's own columns, so that everything after it reads on. Pure.
import { SILVER_VIEW } from './pack';
import type { SharedColumn } from './share';

/** @guide checks 30 Clean the data first
 * Some files need a fix before any definition applies: test orders, repeated rows, a region written two ways. In [[Build]], under **Rows kept at each step**, [[Add a cleaning query]] takes one SQL query that reads `raw` and gives back the same columns.
 *
 * ```sql
 * SELECT DISTINCT * FROM raw WHERE status <> 'test'
 * ```
 *
 * The charts and the [checks](checks) then read what it gives, and the rows are counted at three steps: in the file, after cleaning, and in the charts. [[Show the rows left out]] opens the ones that went in the [[SQL]] tab, on this computer. The query can only read the open file, like any other [SQL](sql) you write here. [[Undo]] takes it back.
 *
 * It isn't for a Live ClickHouse dataset, whose own query can do the same.
 */

export const MAX_SILVER = 20_000;

/** Why what the query gives can't take the place of the file, or null when it can. */
export function silverProblem(file: readonly SharedColumn[], given: readonly SharedColumn[]): string | null {
  const got = new Map(given.map((c) => [c.name, c.type])), names = (l: readonly SharedColumn[]) => l.slice(0, 5).map((c) => `"${c.name}"`).join(', ');
  if (got.size !== given.length) return 'It gives two columns of the same name.';
  const gone = file.filter((c) => !got.has(c.name)), extra = given.filter((c) => !file.some((f) => f.name === c.name)), other = file.filter((c) => got.has(c.name) && got.get(c.name) !== c.type);
  if (gone.length) return `It leaves out ${names(gone)}. Give back every column of the file: start with SELECT * FROM raw.`;
  if (extra.length) return `It adds ${names(extra)}. Give back only the columns of the file.`;
  if (other.length) return `It changes the type of ${other.slice(0, 5).map((c) => `"${c.name}" from ${c.type} to ${got.get(c.name)}`).join(', ')}. Cast it back.`;
  return null;
}

/** Why a query can give other rows each time it runs, or null. Every reader runs it again, and all have to see the same numbers. */
export function changesByItself(sql: string): string | null {
  const text = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""').replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const found = /\b(random|uuid|gen_random_uuid|uuidv4|uuidv7|now|today|get_current_timestamp|get_current_time|transaction_timestamp)\s*\(|\b(current_date|current_timestamp|current_time|localtime|localtimestamp)\b|\b(?:using|table)\s*sample\b/i.exec(text);
  return found ? `It uses ${(found[1] ?? found[2] ?? 'a sample').toLowerCase()}, so it can give other rows each time it runs. Readers have to see the numbers you checked: write the date or the condition out.` : null;
}

/** The step it is, for a view that reads it. */
export const silverStep = (sql: string) => ({ id: SILVER_VIEW, sql });
