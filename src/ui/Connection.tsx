import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { catalog, connect, forget, hasPassword, preview, useConnection, type Preview } from '../app/connection';
import { copyFromClickHouse, openLive, useApp } from '../app/store';
import { DEFAULT_COPY_ROWS, PREVIEW_ROWS, aboutTable, searchCatalog, tableQuery, type CatalogTable } from '../core/clickhouse';
import { Button, cx } from './primitives';

const input = 'mt-1 h-8 w-full rounded-md border border-line bg-panel px-2 font-mono text-xs outline-none focus:border-accent';

/** What the connection is doing, in a line. */
export function ConnectionStatus() {
  const { status, info, error, address } = useConnection();
  if (status === 'checking') return <p className="text-xs text-muted">Checking {address?.url}…</p>;
  if (status === 'error') return <p role="alert" className="rounded-md bg-bad-soft px-2.5 py-1.5 text-xs text-bad">{error}</p>;
  if (status === 'ok' && info) {
    return (
      <div className="text-xs">
        <p><span className="font-medium text-good">● Connected</span> to ClickHouse {info.version} as {address?.user}. {info.readonly === 0 ? 'Every query asks it to refuse changes.' : 'This user can only read.'}</p>
        {info.readonly === 1 && <p className="mt-1 text-warn">Its profile has readonly=1, so it may not change the output setting DataPier needs, and copying will fail. Ask the admin for readonly=2.</p>}
      </div>
    );
  }
  return null;
}

interface Draft { url: string; user: string; database: string; remember: boolean }

/** The saved details, to fill the fields with. The password is never filled in: a placeholder says one is kept. */
function useDraft(when: boolean): [Draft, Dispatch<SetStateAction<Draft>>, string, Dispatch<SetStateAction<string>>] {
  const address = useConnection((s) => s.address);
  const remember = useConnection((s) => s.remember);
  const [draft, setDraft] = useState<Draft>({ url: '', user: '', database: '', remember: false });
  const [password, setPassword] = useState('');
  useEffect(() => {
    if (!when) return;
    setDraft({ url: address?.url ?? '', user: address?.user ?? '', database: address?.database ?? '', remember });
    setPassword('');
  }, [when, address, remember]);
  return [draft, setDraft, password, setPassword];
}

/** Server, user, password and database: the same fields in the dialog and on the start page. */
function ConnectFields({ draft, setDraft, password, setPassword }: {
  draft: Draft; setDraft: (d: Draft) => void; password: string; setPassword: (p: string) => void;
}) {
  const held = hasPassword();
  return (
    <>
      <label className="mt-3 block text-xs font-medium">Server address
        <input aria-label="Server address" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://clickhouse.example.com:8443" spellCheck={false} className={input} />
      </label>
      <div className="mt-3 flex gap-2">
        <label className="block flex-1 text-xs font-medium">User
          <input aria-label="User" value={draft.user} onChange={(e) => setDraft({ ...draft, user: e.target.value })} placeholder="default" autoComplete="username" spellCheck={false} className={input} />
        </label>
        <label className="block flex-1 text-xs font-medium">Password
          <input aria-label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={held ? 'Kept: type to change' : ''} autoComplete="current-password" className={input} />
        </label>
      </div>
      <label className="mt-3 block text-xs font-medium">Database <span className="font-normal text-muted">(optional)</span>
        <input aria-label="Database" value={draft.database} onChange={(e) => setDraft({ ...draft, database: e.target.value })} placeholder="the user's default" spellCheck={false} className={input} />
      </label>
      <label className="mt-3 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={draft.remember} onChange={(e) => setDraft({ ...draft, remember: e.target.checked })} />
        Remember the password on this computer
      </label>
      <p className="mt-1 text-[11px] text-muted">Otherwise it is kept in this tab until you close it. It never goes into the Logs, a share link or a model.</p>
    </>
  );
}

const ADMIN_DOCS = `${import.meta.env.BASE_URL}docs/guide/data.html#from-clickhouse`;

/** Where ClickHouse is and who signs in, from the settings menu: to change or forget the connection. */
export function ConnectionDialog() {
  const open = useConnection((s) => s.open);
  const address = useConnection((s) => s.address);
  const [draft, setDraft, password, setPassword] = useDraft(open);
  if (!open) return null;
  const close = () => useConnection.setState({ open: false });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" onClick={close}>
      <form
        role="dialog" aria-label="ClickHouse connection" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
        onSubmit={(e) => { e.preventDefault(); void connect(draft, password || undefined); }}
        className="w-full max-w-md rounded-xl border border-line bg-panel p-5 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">ClickHouse connection</h2>
          <button type="button" onClick={close} className="cursor-pointer text-muted hover:text-ink" aria-label="Close">✕</button>
        </div>
        <p className="mt-1 text-xs text-muted">Copy a query's rows from your ClickHouse into this tab, or open it live and leave them there. DataPier only reads, and the server must allow requests from this site. <a className="text-accent" href={ADMIN_DOCS} target="_blank" rel="noreferrer">What the admin must allow</a></p>
        <ConnectFields draft={draft} setDraft={setDraft} password={password} setPassword={setPassword} />
        <div className="mt-3"><ConnectionStatus /></div>
        <div className="mt-4 flex gap-2">
          <Button type="submit" variant="primary" disabled={!draft.url.trim()}>Connect</Button>
          {address && <Button type="button" onClick={() => { forget(); setPassword(''); }}>Forget</Button>}
        </div>
      </form>
    </div>
  );
}

/** @guide data 15 Explore a ClickHouse server
 * On the start page, choose **ClickHouse**. The connect step is filled in from the last connection; choose **Continue**, and DataPier checks the server and what the user may do.
 *
 * Then the explorer lists the server's databases and tables, with their rows and size where ClickHouse keeps them. Type in **Search** to find a database, a table or a column. Click a table to see its columns and to write `SELECT * FROM database.table` into the query, then change the query as you like.
 *
 * **Preview** shows its first 100 rows, read on the server, before anything is copied. Then choose **Copy into the browser**, or **Open live** to leave the rows in ClickHouse. **Open in ClickHouse Play** opens the server's own query page in a new tab, where it asks for the password itself.
 */

/** Step 2 on the start page: the connection, filled in from the saved one. An error keeps you here. */
function ConnectStep() {
  const status = useConnection((s) => s.status);
  const [draft, setDraft, password, setPassword] = useDraft(true);
  const submit = async () => {
    await connect(draft, password || undefined);
    if (useConnection.getState().status === 'ok') useConnection.setState({ step: 'explore', failed: '' });
  };
  return (
    <form aria-label="Connect to ClickHouse" className="rounded-lg border border-accent bg-panel p-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="text-xs text-muted">DataPier only reads, and the server must allow requests from this site. <a className="text-accent" href={ADMIN_DOCS} target="_blank" rel="noreferrer">What the admin must allow</a></p>
      <ConnectFields draft={draft} setDraft={setDraft} password={password} setPassword={setPassword} />
      <div className="mt-3"><ConnectionStatus /></div>
      <div className="mt-3 flex gap-2">
        <Button type="submit" variant="primary" disabled={!draft.url.trim() || status === 'checking'}>Continue</Button>
        <Button type="button" onClick={() => useConnection.setState({ step: 'closed' })}>Cancel</Button>
      </div>
    </form>
  );
}

/** The server's databases and tables, searchable. A click on a table shows its columns and writes its query. */
function Explorer({ onTable }: { onTable: (t: CatalogTable) => void }) {
  const [tables, setTables] = useState<CatalogTable[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string>('');
  const load = () => {
    setError('');
    setTables(null);
    catalog().then(setTables, (e: Error) => setError(e.message));
  };
  useEffect(load, []);
  const found = useMemo(() => searchCatalog(tables ?? [], search), [tables, search]);
  const byDatabase = useMemo(() => {
    const groups = new Map<string, typeof found>();
    for (const f of found) groups.set(f.table.database, [...(groups.get(f.table.database) ?? []), f]);
    return [...groups];
  }, [found]);
  const key = (t: CatalogTable) => `${t.database}.${t.name}`;

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-bad-soft px-2.5 py-1.5 text-xs text-bad">
        <span>Couldn't list the tables. {error}</span>
        <Button size="sm" onClick={load}>Try again</Button>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className="flex items-center gap-2 border-b border-line px-2.5 py-1.5">
        <input
          aria-label="Search tables and columns" value={search} onChange={(e) => setSearch(e.target.value)} spellCheck={false}
          placeholder="Search databases, tables and columns" className="h-7 min-w-0 flex-1 bg-transparent text-xs outline-none"
        />
        <span className="shrink-0 text-[11px] text-muted">{tables ? `${found.length} of ${tables.length} tables` : 'Listing the tables…'}</span>
      </div>
      <ul aria-label="Databases and tables" className="max-h-64 overflow-y-auto py-1 text-xs">
        {tables && !found.length && <li className="px-2.5 py-1 text-muted">{tables.length ? 'Nothing matches.' : 'This user can see no tables.'}</li>}
        {byDatabase.map(([database, items]) => (
          <li key={database}>
            <p className="px-2.5 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{database}</p>
            <ul>
              {items.map(({ table, columns }) => {
                const shown = open === key(table);
                const about = aboutTable(table);
                return (
                  <li key={table.name}>
                    <button
                      type="button" aria-expanded={shown} onClick={() => { setOpen(shown ? '' : key(table)); onTable(table); }}
                      className={cx('flex w-full cursor-pointer items-baseline gap-2 px-2.5 py-0.5 text-left hover:bg-wash', shown && 'bg-accent-soft')}
                    >
                      <span className="font-mono">{table.name}</span>
                      {about && <span className="text-[11px] text-muted">{about}</span>}
                      {!shown && columns.length > 0 && <span className="ml-auto truncate text-[11px] text-accent">{columns.join(', ')}</span>}
                    </button>
                    {shown && (
                      <ul aria-label={`Columns of ${table.name}`} className="mb-1 ml-5 border-l border-line pl-2">
                        {table.columns.map((c) => (
                          <li key={c.name} className={cx('flex gap-2 font-mono text-[11px]', columns.includes(c.name) && 'text-accent')}>
                            <span>{c.name}</span><span className="text-muted">{c.type}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

const cell = (v: unknown): string => {
  const text = typeof v === 'string' ? v : JSON.stringify(v);
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
};

/** The first rows of the query, as the server sent them. */
function PreviewTable({ result }: { result: Preview }) {
  return (
    <div className="mt-2 rounded-lg border border-line bg-panel">
      <p className="border-b border-line px-2.5 py-1 text-[11px] text-muted">
        {result.rows.length < PREVIEW_ROWS ? `All ${result.rows.length} ${result.rows.length === 1 ? 'row' : 'rows'}` : `The first ${PREVIEW_ROWS} rows`}, read on the server. Nothing is copied yet.
      </p>
      <div className="max-h-72 overflow-auto">
        <table aria-label="Preview" className="w-max min-w-full border-collapse font-mono text-[11px]">
          <thead className="sticky top-0 bg-panel">
            <tr>{result.columns.map((c) => <th key={c.name} title={c.type} className="border-b border-line px-2 py-1 text-left font-semibold">{c.name}</th>)}</tr>
          </thead>
          <tbody>
            {result.rows.map((row, i) => (
              <tr key={i} className="odd:bg-wash/50">
                {row.map((v, j) => <td key={j} className={cx('whitespace-nowrap px-2 py-0.5', v === null && 'text-muted')}>{v === null ? 'NULL' : cell(v)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Step 3 on the start page: explore, write the query, preview it, then copy or open live. */
function ExploreStep() {
  const address = useConnection((s) => s.address)!;
  const sql = useConnection((s) => s.copySql);
  const failed = useConnection((s) => s.failed);
  const [limit, setLimit] = useState(DEFAULT_COPY_ROWS.toLocaleString('en-US'));
  const [shown, setShown] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const most = Number(limit.replace(/[,\s_]/g, ''));
  const ok = Number.isInteger(most) && most > 0;
  const setSql = (copySql: string) => { useConnection.setState({ copySql }); setShown(null); };
  // The page's own error line is at its foot, out of sight from here: a failed Copy or Open live says so under the query.
  const run = async (action: () => Promise<void>) => {
    useConnection.setState({ failed: '' });
    await action();
    useConnection.setState({ failed: useApp.getState().error ?? '' });
  };
  const look = async () => {
    useConnection.setState({ failed: '' });
    setPreviewing(true);
    try { setShown(await preview(sql)); } catch (e) { setShown(null); useConnection.setState({ failed: (e as Error).message }); }
    setPreviewing(false);
  };
  const refused = /didn't accept this user and password/i.test(failed);
  const host = new URL(address.url).host;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span><span className="text-good">●</span> {address.user}@{host}{address.database ? ` · ${address.database}` : ''}</span>
        <button type="button" className="cursor-pointer text-accent" onClick={() => useConnection.setState({ step: 'connect' })}>Change</button>
        <a className="text-accent" href={`${address.url}/play`} target="_blank" rel="noreferrer" title="The server's own query page. It asks for the password itself.">Open in ClickHouse Play ↗</a>
        <button type="button" className="ml-auto cursor-pointer text-muted hover:text-ink" onClick={() => useConnection.setState({ step: 'closed' })}>Close</button>
      </div>
      <Explorer onTable={(t) => setSql(tableQuery(t))} />
      <form className="mt-2" onSubmit={(e) => { e.preventDefault(); if (ok) void run(() => copyFromClickHouse(sql, most)); }}>
        <textarea
          aria-label="ClickHouse query" value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} rows={3}
          placeholder="Click a table, or write a query: SELECT * FROM events WHERE day >= '2024-01-01'"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }}
          className="w-full rounded-md border border-line bg-panel px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent"
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-2">
          <Button type="button" disabled={!sql.trim() || previewing} onClick={() => void look()} title={`Run the query on the server and show its first ${PREVIEW_ROWS} rows`}>{previewing ? 'Previewing…' : 'Preview'}</Button>
          <Button type="submit" variant="primary" disabled={!sql.trim() || !ok}>Copy into the browser</Button>
          <Button type="button" disabled={!sql.trim()} onClick={() => void run(() => openLive(sql))} title="Leave the rows in ClickHouse: every chart is a query there">Open live</Button>
          <label className="flex items-center gap-2">
            at most
            <input aria-label="Most rows to copy" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={cx('h-7 w-28 rounded-md border bg-panel px-2 text-ink outline-none focus:border-accent', ok ? 'border-line' : 'border-bad')} />
            rows
          </label>
        </div>
        {failed && (
          <div role="alert" className="mt-1.5 flex flex-wrap items-center gap-2 rounded-md bg-bad-soft px-2.5 py-1.5 text-xs text-bad">
            <span>{failed}{refused && !hasPassword() ? ' The password is kept only in the tab where it was typed, so this tab has none.' : ''}</span>
            {refused && <Button size="sm" onClick={() => useConnection.setState({ step: 'connect' })}>Enter the password…</Button>}
          </div>
        )}
        {shown && <PreviewTable result={shown} />}
        <p className="mt-1 text-xs text-muted">Copy: the rows come from your server straight to this tab, and from then on everything runs here, as with a file. Live: the rows stay in ClickHouse, and every chart and answer is a read-only query there, so any size works.</p>
      </form>
    </div>
  );
}

/** On the start page: ClickHouse as a source. Choose it, connect, explore, then copy or open live. */
export function FromClickHouse() {
  const step = useConnection((s) => s.step);
  const address = useConnection((s) => s.address);
  if (step === 'connect') return <ConnectStep />;
  if (step === 'explore' && address) return <ExploreStep />;
  const choose = () => useConnection.setState({ step: useConnection.getState().status === 'ok' ? 'explore' : 'connect', failed: '' });
  return (
    <div className="flex items-center gap-3">
      <Button onClick={choose}>Choose ClickHouse</Button>
      <span className="text-xs text-muted">{address ? `${address.user}@${new URL(address.url).host}: ` : ''}browse its tables, then copy a query's rows into this tab or open it live.</span>
    </div>
  );
}

/** In the settings menu: the connection, or the way to make one. */
export function ClickHouseButton({ onOpen }: { onOpen: () => void }) {
  const { address, status } = useConnection();
  const dot = status === 'ok' ? 'bg-good' : status === 'error' ? 'bg-bad' : status === 'checking' ? 'bg-muted animate-pulse' : 'bg-line';
  return (
    <button className="flex flex-1 cursor-pointer items-center gap-1.5 rounded-md border border-line px-2 py-1 text-left hover:bg-wash" onClick={() => { onOpen(); useConnection.setState({ open: true }); }}>
      {address && <span className={cx('h-2 w-2 rounded-full', dot)} />}
      <span className="flex-1 truncate">{address ? `${address.user}@${new URL(address.url).host}` : 'Connect…'}</span>
    </button>
  );
}
