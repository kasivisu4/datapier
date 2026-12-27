// Runs the cleaning query (core/silver.ts) and keeps what it gives, on whichever engine it is handed.
import { quoteIdent, RAW_TABLE, SILVER_VIEW } from '../core/pack';
import { changesByItself, silverProblem } from '../core/silver';

interface Engine {
  query(sql: string, source: string): Promise<Record<string, unknown>[]>;
  exec(sql: string, source: string): Promise<void>;
  guardedQuery(sql: string, tables: string[], source: string, limit: number, scope: (body: string) => string): Promise<{ ok: true; rows: Record<string, unknown>[] } | { ok: false; reason: string }>;
  isLive(): boolean;
}

/** More rows than this many times the file's is a join gone wrong, and would fill the memory. */
const MOST_ROWS = 10;

export function cleaning({ query, exec, guardedQuery, isLive }: Engine) {
  /** What the cleaning query was run as, so that it runs once for the same rows. Empty: there is none. */
  let cleaned = '';
  /**
   * Run the cleaning query on the file and keep what it gives, for the definitions to read. The SQL can be someone else's,
   * so it passes the guard each time and may read only the file. Throws, and changes nothing, when it can't be used.
   * `again`: the file is another one than when it last ran. Kept as rows, so that it runs once and not for every chart.
   */
  async function clean(sql: string | undefined, again = false): Promise<void> {
    if (!sql) {
      if (cleaned || again) { cleaned = ''; if (!isLive()) await exec(`DROP TABLE IF EXISTS ${SILVER_VIEW}`, 'Take the cleaning query away'); }
      return;
    }
    if (isLive()) throw new Error("A Live dataset can't have a cleaning query. Change its own query instead.");
    if (sql === cleaned && !again) return;
    const checked = await guardedQuery(sql, [RAW_TABLE], 'Cleaning query', 1, (body) => `${body}\n`);
    if (!checked.ok) throw new Error(checked.reason);
    const body = sql.trim().replace(/;\s*$/, ''), next = `${SILVER_VIEW}_next`;
    const shape = async (of: string) => (await query(`DESCRIBE ${of}`, 'Cleaning query')).map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
    const problem = changesByItself(body) ?? silverProblem(await shape(RAW_TABLE), await shape(`SELECT * FROM (\n${body}\n)`));
    if (problem) throw new Error(problem);
    const [{ n }] = await query(`SELECT count(*) AS n FROM ${RAW_TABLE}`, 'Cleaning query'), most = Math.max(Number(n) * MOST_ROWS, 1000);
    try {
      await exec(`CREATE OR REPLACE TABLE ${next} AS SELECT * FROM (\n${body}\n) LIMIT ${most + 1}`, 'Run the cleaning query');
      const [{ n: got }] = await query(`SELECT count(*) AS n FROM ${next}`, 'Cleaning query');
      if (Number(got) > most) throw new Error(`It makes more than ${MOST_ROWS} times the rows of the file. Look at its joins.`);
      if (!Number(got)) throw new Error('It leaves no rows.');
      await exec(`DROP TABLE IF EXISTS ${SILVER_VIEW}`, 'Cleaning query');
      await exec(`ALTER TABLE ${next} RENAME TO ${SILVER_VIEW}`, 'Cleaning query');
      cleaned = sql;
    } catch (e) {
      await exec(`DROP TABLE IF EXISTS ${next}`, 'Cleaning query').catch(() => {});
      throw new Error((e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, '').split('\n')[0], { cause: e });
    }
  }
  /** The rows the cleaning query gives when the file has only these columns, or why it doesn't run on them. */
  async function cleanedRows(sql: string, columns: string[]): Promise<number> {
    const r = await guardedQuery(sql, [RAW_TABLE], 'Cleaning query on the chosen columns', 1, (body) => `WITH ${RAW_TABLE} AS (SELECT ${columns.map(quoteIdent).join(', ')} FROM main.${RAW_TABLE}) SELECT count(*) AS n FROM (\n${body}\n) AS q`);
    if (!r.ok) throw new Error(r.reason);
    return Number(r.rows[0]?.n);
  }
  return { clean, cleanedRows };
}
