// Which kind of data file this is, and the column types DataPier stores it with. Pure: no DOM, no I/O.

/** @guide data 0
 * DataPier opens {{files}} files of up to {{maxFile}}. Drop one on the start page, or click to choose it. It is read inside the browser tab.
 */

/** @guide data 20 Limits
 * - Small Parquet and JSON files can hold a lot. Once unpacked, the data can be at most {{maxTable}}; DataPier stops and says so.
 * - Times with a time zone are stored in UTC.
 * - `NaN` and infinity in a column of numbers count as missing.
 * - Text files must be saved as UTF-8.
 * - At most {{maxSources}} [sources](data#work-with-several-sources) are open at once, and all of them share the memory of the tab.
 */

export type DataFormat = 'csv' | 'json' | 'parquet';

/** The largest file, and the most data one may hold once unpacked: a tab has 4 GB for the engine, which stops answering as it fills up. In bytes. */
export const MAX_FILE = 1024 ** 3;
export const MAX_TABLE = 2.5 * 1024 ** 3;
/** What the file picker offers. */
export const ACCEPTED_FILES = '.csv,.tsv,.json,.jsonl,.ndjson,.parquet';

const BY_EXTENSION: Record<string, DataFormat> = { csv: 'csv', tsv: 'csv', txt: 'csv', json: 'json', jsonl: 'json', ndjson: 'json', parquet: 'parquet' };

export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';

/**
 * The format of a file, from its name and its first bytes. The name decides between text formats, since JSON
 * can be hard to tell from CSV. The bytes catch what a name hides: a web page, a spreadsheet, a Parquet file
 * from a link with no file name.
 */
export function formatOf(name: string, head: Uint8Array): DataFormat {
  const start = new TextDecoder().decode(head.slice(0, 512)).replace(/^\uFEFF/, '').trimStart();
  const named = BY_EXTENSION[extensionOf(name)];
  if (!head.length) throw new Error('This file is empty.');
  if (start.startsWith('PAR1')) return 'parquet';
  if (named === 'parquet') throw new Error('This file is named .parquet, but it is not a Parquet file.');
  if (start.startsWith('PK')) throw new Error('This is a zip or Excel file. Export the data as CSV and load that.');
  if (/^<(!doctype|html|head|body|\?xml)/i.test(start)) throw new Error('This is a web page, not a data file.');
  if (named) return named;
  if (head.slice(0, 512).includes(0)) throw new Error("This isn't a CSV, JSON or Parquet file.");
  return /^[[{]/.test(start) ? 'json' : 'csv';
}

/** Checking a CSV file before loading it holds the checked part in memory, so larger files are checked up to here. */
export const CSV_CHECKED = 500 * 1024 ** 2;

/**
 * How many rows of a CSV file DuckDB looks at before it settles the quotes and the column types. -1 is every row.
 * With fewer, a first quote further down stops the load, and a first decimal further down is silently rounded to
 * a whole number. `head` is the start of the file, to judge how long its rows are.
 */
export function csvRowsToCheck(size: number, head: Uint8Array, most = CSV_CHECKED): number {
  if (size <= most) return -1;
  const lines = head.reduce((n, byte) => n + (byte === 10 ? 1 : 0), 0);
  return Math.max(20_000, Math.floor((most * lines) / head.length));
}

/** Reads a CSV file as plain text, so it fails at the first row with too many or too few values, and names it. */
export const findBrokenRowSql = (file: string) => `SELECT count(COLUMNS(*)) FROM read_csv('${file}', sample_size = 100, all_varchar = true, quote = '"')`;

/**
 * What is wrong with a CSV file, in DuckDB's words: the line, what it says, and the reason. The rest of its
 * message is advice on SQL options.
 */
export function csvProblem(message: string): string {
  if (/not utf-8 encoded/i.test(message)) return 'This CSV file isn\'t saved as UTF-8 text, so its letters can\'t be read. Save it again as UTF-8 (in Excel: Save As, "CSV UTF-8") and open that.';
  const lines = message.replace(/^.*?Error: /, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const short = (l: string) => (l.length > 200 ? `${l.slice(0, 200)}…` : l);
  return `This CSV file can't be read. DuckDB says: ${lines.slice(0, lines[0]?.startsWith('CSV Error') ? 3 : 1).map(short).join(' · ')}`;
}

/** Said of a file with the names of its columns and nothing under them. */
export const NO_ROWS = 'This file has no rows, only the names of its columns.';

/**
 * A column as it is read from a file. NaN and infinity in a column of numbers are kept as missing: one of them would
 * make every total and average NaN too. `name` is quoted.
 */
export function storedColumn(name: string, type: string): string {
  const stored = storedType(type), value = stored === type ? name : `CAST(${name} AS ${stored})`;
  if (stored === 'DOUBLE' || stored === 'FLOAT') return `CASE WHEN isfinite(${value}) THEN ${value} END AS ${name}`;
  return stored === type ? name : `${value} AS ${name}`;
}

/**
 * The type a column is stored as, given the one it has in the file. Times with a time zone are kept as UTC times:
 * grouping them by month or day needs DuckDB's icu extension, which the threaded build can't load.
 */
export function storedType(type: string): string {
  if (type === 'TIMESTAMP WITH TIME ZONE') return 'TIMESTAMP';
  if (type === 'TIME WITH TIME ZONE') return 'TIME';
  // JSON is a type of the json extension, and NULL is a column with no values at all.
  return /\bJSON\b|"NULL"|WITH TIME ZONE/.test(type) ? 'VARCHAR' : type;
}
