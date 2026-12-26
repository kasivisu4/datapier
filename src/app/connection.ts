// The ClickHouse Connection: where the server is, who signs in, and the password. Only this file holds the password,
// and it uses it only to sign each request. It is not in the app's state, so it never reaches the Logs, a share link,
// a model or an agent. It is kept in this tab (sessionStorage) unless the person asks to remember it.
import { create } from 'zustand';
import {
  COLUMNS_SQL, COPY_SETTINGS, PREVIEW_ROWS, SERVER_INFO_SQL, TABLES_SQL, catalogFrom, chError, chRequest, copyName, copySql,
  countSql, describeSql, previewSql, queryBody, serverUrl, unreachable, type CatalogTable, type ClickHouseAddress, type ServerInfo,
} from '../core/clickhouse';
import { logStart } from './log';

const KEY = 'datapier.clickhouse';
const PASSWORD_KEY = 'datapier.clickhouse.password';

export interface ConnectionState {
  /** Null until the person gives one. */
  address: ClickHouseAddress | null;
  /** Keep the password in this browser after the tab closes. */
  remember: boolean;
  status: 'none' | 'checking' | 'ok' | 'error';
  /** What the server said about itself and this user, once checked. */
  info: ServerInfo | null;
  error: string;
  /** The connection dialog is open. */
  open: boolean;
  /** The query on the start page, kept while it runs so a failed one can be corrected. In memory only. */
  copySql: string;
  /** The last Copy or Open live that failed, shown under the query rather than at the foot of the page. */
  failed: string;
  /** Where the start page's ClickHouse source is: not chosen, the connect step, or the explorer. In memory only. */
  step: 'closed' | 'connect' | 'explore';
  /** The address of a server the workspace lists, to fill in for the person. */
  offered: string | null;
}

const storage = (remember: boolean): Storage | null => {
  try { return remember ? localStorage : sessionStorage; } catch { return null; }
};

function saved(): Pick<ConnectionState, 'address' | 'remember'> {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s?.url) return { address: { url: String(s.url), user: String(s.user ?? ''), database: String(s.database ?? '') }, remember: !!s.remember };
  } catch { /* nothing saved */ }
  return { address: null, remember: false };
}

const start = typeof localStorage === 'undefined' ? { address: null, remember: false } : saved();
let password = storage(start.remember)?.getItem(PASSWORD_KEY) ?? '';

export const useConnection = create<ConnectionState>(() => ({ ...start, status: 'none', info: null, error: '', open: false, copySql: '', failed: '', step: 'closed', offered: null }));

/** Whether a password is held, without giving it out. */
export const hasPassword = () => password !== '';

/**
 * Save where the server is and who signs in, then check that it answers. `nextPassword` undefined keeps the one
 * held. The password goes to sessionStorage, or to localStorage when `remember` is ticked, and nowhere else.
 */
export async function connect(given: { url: string; user: string; database: string; remember: boolean }, nextPassword?: string): Promise<void> {
  let address: ClickHouseAddress;
  try {
    address = { url: serverUrl(given.url, location.protocol), user: given.user.trim() || 'default', database: given.database.trim() };
  } catch (e) {
    useConnection.setState({ status: 'error', error: (e as Error).message, info: null });
    return;
  }
  if (nextPassword !== undefined) password = nextPassword;
  localStorage.setItem(KEY, JSON.stringify({ ...address, remember: given.remember }));
  sessionStorage.removeItem(PASSWORD_KEY);
  localStorage.removeItem(PASSWORD_KEY);
  if (password) storage(given.remember)?.setItem(PASSWORD_KEY, password);
  useConnection.setState({ address, remember: given.remember, status: 'checking', error: '', info: null, failed: '', offered: null });
  try {
    const info = await serverInfo(address);
    useConnection.setState({ status: 'ok', info });
  } catch (e) {
    useConnection.setState({ status: 'error', error: (e as Error).message });
  }
}

/** Forget the server, the user and the password, everywhere they were kept. */
export function forget(): void {
  password = '';
  localStorage.removeItem(KEY);
  localStorage.removeItem(PASSWORD_KEY);
  sessionStorage.removeItem(PASSWORD_KEY);
  useConnection.setState({ address: null, remember: false, status: 'none', info: null, error: '', step: 'closed' });
}

/** One request, logged without the password. Throws an Error in words when the server can't be reached or refuses. */
async function send(
  address: ClickHouseAddress, sql: string, purpose: string,
  opts: { readonly: number | null; settings?: Record<string, string>; kind?: 'sql' | 'chart'; signal?: AbortSignal },
): Promise<Response> {
  const { url, init } = chRequest(address, password, sql, opts);
  const done = logStart({
    kind: opts.kind ?? 'sql', source: 'ClickHouse', title: purpose,
    request: { server: address.url, user: address.user, ...(address.database ? { database: address.database } : {}), sql, settings: new URL(url).searchParams.toString() || undefined },
  });
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: opts.signal });
  } catch (e) {
    if (opts.signal?.aborted) { done({ status: 'error', error: 'Cancelled' }); throw e; }
    const error = unreachable(address.url);
    done({ status: 'error', error });
    throw new Error(error);
  }
  if (!res.ok) {
    const error = chError(res.status, await res.text().catch(() => ''));
    done({ status: 'error', error });
    throw new Error(error);
  }
  done({ response: { status: res.status } });
  return res;
}

const json = async <T>(res: Response): Promise<T[]> => ((await res.json()) as { data: T[] }).data;

async function serverInfo(address: ClickHouseAddress): Promise<ServerInfo> {
  const [row] = await json<{ version: string; readonly: number }>(await send(address, SERVER_INFO_SQL, 'Check the connection', { readonly: null }));
  return { version: String(row?.version ?? ''), readonly: Number(row?.readonly ?? 0) };
}

/** A query's rows on their way: a name for the dataset, the Arrow stream, and how to count every row if needed. */
export interface Copy { name: string; stream: ReadableStream<Uint8Array>; countAll: () => Promise<number> }

/**
 * Start copying at most `limit` rows of `sql`. Every request asks the server to refuse changes. Throws an Error in
 * words when there is no connection or the server refuses.
 */
export async function startCopy(sql: string, limit: number): Promise<Copy> {
  const { address } = useConnection.getState();
  if (!address) throw new Error('Connect to ClickHouse first: open Settings, at the bottom left, and choose ClickHouse.');
  const body = queryBody(sql);
  const info = useConnection.getState().info ?? await serverInfo(address);
  useConnection.setState({ info, status: 'ok', error: '' });
  const columns = await json<{ name: string; type: string }>(await send(address, describeSql(body), 'Read the columns of the query', { readonly: info.readonly }));
  const res = await send(address, copySql(columns, body, limit), `Copy at most ${limit.toLocaleString('en-US')} rows`, { readonly: info.readonly, settings: COPY_SETTINGS });
  if (!res.body) throw new Error('ClickHouse sent no rows.');
  return {
    name: copyName(body),
    stream: res.body,
    countAll: async () => Number((await json<{ n: string | number }>(await send(address, countSql(body), 'Count every row of the query', { readonly: info.readonly })))[0]?.n ?? 0),
  };
}

/** The connection's address and what the server said about this user, checking first if it hasn't been. */
async function checked(): Promise<{ address: ClickHouseAddress; info: ServerInfo }> {
  const { address } = useConnection.getState();
  if (!address) throw new Error('Connect to ClickHouse first.');
  const info = useConnection.getState().info ?? await serverInfo(address);
  if (!useConnection.getState().info) useConnection.setState({ info, status: 'ok', error: '' });
  return { address, info };
}

/** The databases, tables and columns this user can see, for the explorer. Two read-only queries of `system`. */
export async function catalog(): Promise<CatalogTable[]> {
  const { address, info } = await checked();
  const [tables, columns] = await Promise.all([
    send(address, TABLES_SQL, 'List the tables', { readonly: info.readonly }).then((r) => json<Parameters<typeof catalogFrom>[0][number]>(r)),
    send(address, COLUMNS_SQL, 'List the columns', { readonly: info.readonly }).then((r) => json<Parameters<typeof catalogFrom>[1][number]>(r)),
  ]);
  return catalogFrom(tables, columns);
}

/** The first rows of a query, read-only, to look at before anything is copied. */
export interface Preview { columns: { name: string; type: string }[]; rows: unknown[][] }

export async function preview(sql: string): Promise<Preview> {
  const body = queryBody(sql);
  const { address, info } = await checked();
  const res = await send(address, previewSql(body), `Preview ${PREVIEW_ROWS} rows`, { readonly: info.readonly });
  const out = (await res.json()) as { meta: { name: string; type: string }[]; data: unknown[][] };
  return { columns: out.meta, rows: out.data };
}

/** Settings for every query of a Live dataset: errors before any rows, Arrow DuckDB-Wasm can read, numbers as numbers. */
const LIVE_SETTINGS = {
  wait_end_of_query: '1',
  output_format_arrow_compression_method: 'none',
  output_format_json_quote_64bit_integers: '0',
} as const;

/**
 * One query of a Live dataset, read-only, as JSON rows (`JSON`) or Arrow (`ArrowStream`). `sql` already has the
 * dataset's views written in. Throws an Error in words when there is no connection or the server refuses.
 */
export async function liveSend(sql: string, purpose: string, format: 'JSON' | 'ArrowStream', opts: { kind?: 'sql' | 'chart'; signal?: AbortSignal } = {}): Promise<Response> {
  const { address } = useConnection.getState();
  if (!address) throw new Error('This dataset is Live in ClickHouse, and there is no connection. Connect again in Settings, at the bottom left, under ClickHouse.');
  const info = useConnection.getState().info ?? await serverInfo(address);
  if (!useConnection.getState().info) useConnection.setState({ info, status: 'ok', error: '' });
  return send(address, sql, purpose, { readonly: info.readonly, settings: { ...LIVE_SETTINGS, default_format: format }, ...opts });
}

/** The columns of a query, as ClickHouse names their types. */
export async function liveColumns(body: string): Promise<{ name: string; type: string }[]> {
  return json(await liveSend(describeSql(body), 'Read the columns of the query', 'JSON'));
}

/** Where the Live dataset's rows are, for the dashboard: "analyst@ch.example.com". */
export const liveServer = () => {
  const a = useConnection.getState().address;
  return a ? `${a.user}@${new URL(a.url).host}` : '';
};
