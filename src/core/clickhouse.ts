// Talking to ClickHouse over HTTP: the address, each request, its errors in words, and the SQL that copies a query's
// rows into the browser. Pure: no fetch, no storage. app/connection.ts sends the requests.

/** @guide data 14 From ClickHouse
 * Copy the result of one query from your own ClickHouse into the browser. Open the settings menu, choose **ClickHouse**, and give the server's address, a user and a password. Then, on the start page, write a query and choose **Copy into the browser**. Its rows, a million at most unless you change it, become the dataset, and from then on everything runs in your tab, as with a file.
 *
 * - **Your password** is kept in this tab only, until you close it, unless you tick **Remember the password on this computer**. It never goes into the Logs, a share link or a model, and an agent can't see it.
 * - **Every query only reads.** DataPier asks ClickHouse to refuse changes (`readonly=1`) on every request, unless the user is read-only already.
 * - **Times** arrive in UTC, and types the browser has no match for, such as `Enum`, `IPv4` or `Int128`, arrive as text.
 *
 * What the ClickHouse admin must allow:
 *
 * 1. **HTTPS.** From DataPier's site, browsers allow `https://` addresses only. `http://localhost` works when DataPier runs on your machine too.
 * 2. **Requests from DataPier's site (CORS).** The browser asks first, with an `OPTIONS` request. Add this to the server's configuration, for example as `config.d/cors.xml`, with DataPier's address in place of `*` if you like:
 *
 * ```xml
 * <clickhouse>
 *   <http_options_response>
 *     <header><name>Access-Control-Allow-Origin</name><value>*</value></header>
 *     <header><name>Access-Control-Allow-Headers</name><value>authorization, content-type</value></header>
 *     <header><name>Access-Control-Allow-Methods</name><value>POST, OPTIONS</value></header>
 *     <header><name>Access-Control-Max-Age</name><value>86400</value></header>
 *   </http_options_response>
 * </clickhouse>
 * ```
 *
 * 3. **A user that may change output settings.** DataPier asks for rows without compression, which the browser can't unpack. A user whose profile has `readonly=1` may not change any setting, so use `readonly=2` for a read-only user, or a user whose grants allow only `SELECT`.
 */

/** Where a ClickHouse server is, and who signs in. The password is kept apart: see app/connection.ts. */
export interface ClickHouseAddress {
  /** The server's HTTP address, such as `https://clickhouse.example.com:8443`. */
  url: string;
  user: string;
  /** Empty for the user's default database. */
  database: string;
}

/** What the server says about itself and this user. `readonly`: 0 may write, 1 may change no setting, 2 may change settings. */
export interface ServerInfo { version: string; readonly: number }

/** The rows copied at most unless the person changes it. */
export const DEFAULT_COPY_ROWS = 1_000_000;

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The server's address, tidied: a missing scheme becomes `https://`, or `http://` on this computer; the path and
 * any sign-in written into it are dropped. Throws an Error in words when a browser on `pageProtocol` can't reach it.
 */
export function serverUrl(text: string, pageProtocol = 'https:'): string {
  const given = text.trim().replace(/\/+$/, '');
  if (!given) throw new Error('Give the address of the ClickHouse server.');
  let u: URL;
  try {
    const bare = !/^[a-z]+:\/\//i.test(given);
    u = new URL(bare ? `http://${given}` : given);
    if (bare && !LOCAL_HOSTS.includes(u.hostname)) u = new URL(`https://${given}`);
  } catch {
    throw new Error(`"${given}" isn't an address. It looks like https://clickhouse.example.com:8443.`);
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('The address must start with https:// (ClickHouse\'s HTTP interface).');
  if (u.protocol === 'http:' && pageProtocol === 'https:' && !LOCAL_HOSTS.includes(u.hostname)) {
    throw new Error('Browsers block http:// addresses from an https:// page. Use the server\'s https:// address.');
  }
  return u.origin;
}

/** `user:password` as HTTP Basic sign-in, in UTF-8, so any character works. */
export function basicAuth(user: string, password: string): string {
  const bytes = new TextEncoder().encode(`${user}:${password}`);
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return `Basic ${btoa(text)}`;
}

/**
 * One request to the server. `readonly` is what `ServerInfo` said, or null before it is known. A user who may write
 * is asked to refuse changes (`readonly=1`), sent last, because once it applies no later setting is allowed. A user
 * who is read-only already gets nothing, since ClickHouse refuses to change `readonly` for them.
 */
export function chRequest(
  address: ClickHouseAddress, password: string, sql: string,
  { readonly, settings = {} }: { readonly: number | null; settings?: Record<string, string> },
): { url: string; init: RequestInit } {
  const params = new URLSearchParams();
  if (address.database.trim()) params.set('database', address.database.trim());
  for (const [k, v] of Object.entries(settings)) params.set(k, v);
  if (readonly === 0) params.set('readonly', '1');
  const query = params.toString();
  return {
    url: `${address.url}/${query ? `?${query}` : ''}`,
    init: {
      method: 'POST',
      headers: { Authorization: basicAuth(address.user, password), 'Content-Type': 'text/plain; charset=utf-8' },
      body: sql,
    },
  };
}

/** What `fetch` throwing means for a ClickHouse server: the browser couldn't reach it, or wasn't allowed to read it. */
export const unreachable = (url: string) =>
  `Couldn't reach ClickHouse at ${url}. Check the address and that the server is running. If it is, the server must let this site read from it (CORS): see the docs for what the admin must allow.`;

/** ClickHouse's error text, in words for the person. */
export function chError(status: number, body: string): string {
  const m = /Code: (\d+)\. (?:DB::Exception: )?([\s\S]*?)(?: \(([A-Z_]+)\))?(?: \(version .*\))?\s*$/.exec(body.trim());
  const code = m ? Number(m[1]) : 0;
  const text = (m?.[2] ?? body.trim()).replace(/\s+/g, ' ').slice(0, 400);
  if (code === 516 || status === 401) return 'ClickHouse didn\'t accept this user and password.';
  if (code === 164 && /Cannot modify '(?!readonly)/.test(text)) {
    return 'This ClickHouse user may not change any setting (its profile has readonly=1), so DataPier can\'t ask for rows the browser can read. Ask the admin for readonly=2, or a user whose grants allow only SELECT.';
  }
  if (code === 164) return `ClickHouse refused, because DataPier only reads: ${text}`;
  if (code === 497) return `This user may not read that: ${text}`;
  return text ? `ClickHouse says: ${text}` : `ClickHouse answered ${status} with no reason.`;
}

/** The query as written, without the semicolons at its end. Throws when there is nothing to run. */
export function queryBody(sql: string): string {
  const body = sql.trim().replace(/[;\s]+$/, '');
  if (!body) throw new Error('Write a query first.');
  return body;
}

export const quoteChIdent = (name: string) => `\`${name.replaceAll('\\', '\\\\').replaceAll('`', '\\`')}\``;

/** What the server and user are: one row, asked without settings, so it works for every user. */
export const SERVER_INFO_SQL = `SELECT version() AS version, toUInt8(getSetting('readonly')) AS readonly FORMAT JSON`;

export const describeSql = (body: string) => `DESCRIBE (\n${body}\n) FORMAT JSON`;
export const countSql = (body: string) => `SELECT count() AS n FROM (\n${body}\n) FORMAT JSON`;

/** Types that reach DuckDB as they are, once `Nullable` and `LowCardinality` are taken off. */
const KEPT = /^(String|U?Int(8|16|32|64)|Float(32|64)|Bool|Date|Date32|UUID|DateTime64\(.+\))$/;

const unwrapped = (type: string): string => {
  const m = /^(?:Nullable|LowCardinality)\((.*)\)$/.exec(type.trim());
  return m ? unwrapped(m[1]) : type.trim();
};

/**
 * The SQL that sends one column the way the browser can store it. ClickHouse sends `DateTime` as whole seconds, and
 * types like `Enum`, `IPv4`, `Int128` or `Tuple` as numbers or bytes: those go as dates with times, or as text.
 */
export function copyColumn(name: string, type: string): string {
  const col = quoteChIdent(name);
  const t = unwrapped(type);
  const decimal = /^Decimal\((\d+),\s*\d+\)$/.exec(t);
  if (KEPT.test(t) || (decimal && Number(decimal[1]) <= 38)) return col;
  if (/^DateTime(\(.*\))?$/.test(t)) return `toDateTime64(${col}, 0) AS ${col}`;
  if (t === 'BFloat16') return `toFloat32(${col}) AS ${col}`;
  return `toString(${col}) AS ${col}`;
}

/** The query that copies at most `limit` rows of `body`, its columns as `copyColumn` sends them, as an Arrow stream. */
export function copySql(columns: { name: string; type: string }[], body: string, limit: number): string {
  return `SELECT ${columns.map((c) => copyColumn(c.name, c.type)).join(', ')} FROM (\n${body}\n) LIMIT ${Math.max(1, Math.floor(limit))} FORMAT ArrowStream`;
}

/** Settings for the copy: Arrow the browser can read, which means no compression. */
export const COPY_SETTINGS = { output_format_arrow_compression_method: 'none', output_format_arrow_low_cardinality_as_dictionary: '0' };

/** A name for the dataset: the table the query reads, if it is plain to see. Never the server's address. */
export function copyName(body: string): string {
  const table = /\bfrom\s+((?:`[^`]+`|"[^"]+"|[\w.]+))/i.exec(body)?.[1]?.replace(/[`"]/g, '');
  return table && !/^\(/.test(table) ? `ClickHouse ${table}` : 'ClickHouse query';
}

// ---------- Arrow stream ----------

/** One message of an Arrow IPC stream: the schema, a dictionary, a batch of rows, or the end. */
export interface ArrowMessage { kind: 'schema' | 'dictionary' | 'batch' | 'end'; bytes: Uint8Array }

const CONTINUATION = 0xffffffff;
const KINDS: Record<number, ArrowMessage['kind']> = { 1: 'schema', 2: 'dictionary', 3: 'batch' };

/**
 * Cuts an Arrow IPC stream, which arrives in pieces of any size, into whole messages. Each message is a marker, the
 * length of its header, the header (a flatbuffer that says the message's kind and body length), then the body.
 */
export class ArrowMessages {
  private buffer = new Uint8Array(0);
  private ended = false;

  /** Add what arrived; returns the messages it completed. */
  push(chunk: Uint8Array): ArrowMessage[] {
    const both = new Uint8Array(this.buffer.length + chunk.length);
    both.set(this.buffer);
    both.set(chunk, this.buffer.length);
    this.buffer = both;
    const out: ArrowMessage[] = [];
    for (let m = this.next(); m; m = this.next()) out.push(m);
    return out;
  }

  /** Call when the stream is over: throws if it stopped inside a message or before the end marker. */
  finish(): void {
    if (this.buffer.length || !this.ended) throw new Error('The rows stopped arriving before the end. Try again, or copy fewer rows.');
  }

  private next(): ArrowMessage | null {
    if (this.ended || this.buffer.length < 8) return null;
    const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
    if (view.getUint32(0, true) !== CONTINUATION) throw new Error('ClickHouse didn\'t send rows in the Arrow format.');
    const headerLength = view.getInt32(4, true);
    if (headerLength === 0) {
      this.ended = true;
      return this.take(8, 'end');
    }
    if (this.buffer.length < 8 + headerLength) return null;
    const { kind, bodyLength } = readHeader(view, 8);
    const total = 8 + headerLength + bodyLength;
    if (this.buffer.length < total) return null;
    return this.take(total, kind);
  }

  private take(length: number, kind: ArrowMessage['kind']): ArrowMessage {
    const bytes = this.buffer.slice(0, length);
    this.buffer = this.buffer.slice(length);
    return { kind, bytes };
  }
}

/** Marks the end of an Arrow stream. */
export const ARROW_END = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0]);

/** A whole Arrow stream of its own: the schema, some messages, and the end. DuckDB inserts one such piece at a time. */
export function arrowPiece(schema: Uint8Array, messages: Uint8Array[]): Uint8Array {
  const all = [schema, ...messages, ARROW_END];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

/** The kind (field 1) and body length (field 3) of the flatbuffer `Message` table at `at`. */
function readHeader(view: DataView, at: number): { kind: ArrowMessage['kind']; bodyLength: number } {
  const table = at + view.getUint32(at, true);
  const vtable = table - view.getInt32(table, true);
  const vtableLength = view.getUint16(vtable, true);
  const field = (i: number) => (4 + i * 2 < vtableLength ? view.getUint16(vtable + 4 + i * 2, true) : 0);
  const kindAt = field(1), bodyAt = field(3);
  const kind = KINDS[kindAt ? view.getUint8(table + kindAt) : 0];
  if (!kind) throw new Error('ClickHouse sent an Arrow message DataPier can\'t read.');
  return { kind, bodyLength: bodyAt ? Number(view.getBigInt64(table + bodyAt, true)) : 0 };
}
