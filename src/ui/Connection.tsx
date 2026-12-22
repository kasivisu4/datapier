import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { catalog, connect, forget, hasPassword, preview, useConnection, type Preview } from '../app/connection';
import { copyFromClickHouse, openLive, useApp } from '../app/store';
import { DEFAULT_COPY_ROWS, PREVIEW_ROWS, aboutTable, searchCatalog, tableQuery, type CatalogTable } from '../core/clickhouse';
import { Button, cx } from './primitives';
import { Marked, external, field, fieldLabel, link, linkMuted, primary } from './startStyle';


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
  const mono = cx(field, 'font-mono text-[13px]');
  return (
    <div className="mt-6 max-w-[440px] space-y-4">
      <label className="block"><span className={fieldLabel}>Server address</span>
        <input aria-label="Server address" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://clickhouse.example.com:8443" spellCheck={false} className={mono} />
      </label>
      <div className="grid grid-cols-2 gap-4">
        <label className="block"><span className={fieldLabel}>User</span>
          <input aria-label="User" value={draft.user} onChange={(e) => setDraft({ ...draft, user: e.target.value })} placeholder="default" autoComplete="username" spellCheck={false} className={mono} />
        </label>
        <label className="block"><span className={fieldLabel}>Password</span>
          <input aria-label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={held ? 'Kept: type to change' : ''} autoComplete="current-password" className={mono} />
        </label>
      </div>
      <label className="block"><span className={fieldLabel}>Database <span className="font-normal text-muted">(optional)</span></span>
        <input aria-label="Database" value={draft.database} onChange={(e) => setDraft({ ...draft, database: e.target.value })} placeholder="the user's default" spellCheck={false} className={mono} />
      </label>
      <div className="mt-2!">
        <label className="flex items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--color-button)]" checked={draft.remember} onChange={(e) => setDraft({ ...draft, remember: e.target.checked })} />
          Remember the password on this computer
        </label>
        <p className="ml-[22px] mt-1 text-[13px] leading-[1.5] text-muted">Otherwise it is kept in this tab until you close it. It never goes into the Logs, a share link or a model.</p>
      </div>
    </div>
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
    <form aria-label="Connect to ClickHouse" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 className="text-[15px] font-medium tracking-[-0.011em]">From ClickHouse</h2>
      <p className="mt-2 text-[14px] leading-[1.5] text-muted">DataBrief only reads, and the server must allow requests from this site. <a className="text-accent underline underline-offset-[3px] hover:text-accent-hover" href={ADMIN_DOCS} target="_blank" rel="noreferrer">What the admin must allow</a></p>
      <ConnectFields draft={draft} setDraft={setDraft} password={password} setPassword={setPassword} />
      <div className="mt-4 max-w-[440px]"><ConnectionStatus /></div>
      <div className="mt-6 flex items-center gap-4">
        <button type="submit" className={primary} disabled={!draft.url.trim() || status === 'checking'}>Continue</button>
        <button type="button" className={linkMuted} onClick={() => useConnection.setState({ step: 'closed' })}>Cancel</button>
      </div>
    </form>
  );
}

/** The server's databases and tables, searchable. Opening a table shows its columns and writes its query; closing it leaves the query alone. */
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
    <div>
      <div className="flex items-center gap-3">
        <input
          aria-label="Search tables and columns" value={search} onChange={(e) => setSearch(e.target.value)} spellCheck={false}
          placeholder="Search databases, tables and columns" className={cx(field, 'min-w-0 flex-1')}
        />
        <span className="shrink-0 font-mono text-[12px] tabular-nums text-muted">{tables ? `${found.length} of ${tables.length} tables` : 'Listing the tables…'}</span>
      </div>
      <ul aria-label="Databases and tables" className="mt-3 max-h-[280px] overflow-y-auto text-[13px]">
        {tables && !found.length && <li className="py-2 text-muted">{tables.length ? 'Nothing matches.' : 'This user can see no tables.'}</li>}
        {byDatabase.map(([database, items]) => (
          <li key={database}>
            <p className="sticky top-0 z-10 bg-surface py-2 text-[12px] font-medium tracking-[0.04em] text-muted"><Marked text={database} query={search} /></p>
            <ul>
              {items.map(({ table, columns }) => {
                const shown = open === key(table);
                const kind = /Dictionary/.test(table.engine) ? 'dictionary' : table.engine === 'MaterializedView' ? 'materialized view' : /View/.test(table.engine) ? 'view' : '';
                const about = table.rows === null && table.bytes === null ? '' : aboutTable(table);
                return (
                  <li key={table.name}>
                    <button
                      type="button" aria-expanded={shown} onClick={() => { setOpen(shown ? '' : key(table)); if (!shown) onTable(table); }}
                      className={cx('flex h-9 w-full cursor-pointer items-center gap-2 border-b border-line px-3 text-left hover:bg-faint', shown && 'shadow-[inset_2px_0_0_var(--color-accent)]')}
                    >
                      <span className="font-mono text-[13px] text-ink"><Marked text={table.name} query={search} /></span>
                      {kind && <span className="text-[12px] text-muted">{kind}</span>}
                      {!shown && columns.length > 0 && <span className="min-w-0 truncate font-mono text-[12px] text-muted">{columns.map((c, i) => <span key={c}>{i > 0 && ', '}<Marked text={c} query={search} /></span>)}</span>}
                      {about && <span className="ml-auto shrink-0 font-mono text-[12px] tabular-nums text-muted">{about}</span>}
                    </button>
                    {shown && (
                      <ul aria-label={`Columns of ${table.name}`} className="border-b border-line py-1 pl-6">
                        {table.columns.map((c) => (
                          <li key={c.name} className="flex h-6 items-center gap-4 font-mono text-[12px]">
                            <span className="text-ink"><Marked text={c.name} query={search} /></span><span className="text-muted">{c.type}</span>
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

/** Numbers line up on the right; maps, arrays and other nested values step back. */
const numeric = (type: string) => /^(Nullable\()?(U?Int|Float|Decimal)/.test(type);
const nested = (type: string) => /^(Nullable\()?(Map|Array|Tuple|JSON|Object|Nested)/.test(type);

/** The first rows of the query, as the server sent them. */
function PreviewTable({ result }: { result: Preview }) {
  const all = result.rows.length < PREVIEW_ROWS;
  return (
    <div className="mt-6">
      <p className="text-[13px] text-ink-2">
        <span className="font-medium text-ink">{all ? `All ${result.rows.length} ${result.rows.length === 1 ? 'row' : 'rows'}` : `The first ${PREVIEW_ROWS} rows`}</span>, read on the server. Nothing is copied yet.
      </p>
      <div className="mt-2 max-h-80 overflow-auto">
        <table aria-label="Preview" className="w-max min-w-full border-collapse font-mono text-[12px] tabular-nums">
          <thead className="sticky top-0 bg-surface">
            <tr>{result.columns.map((c) => <th key={c.name} title={c.type} className={cx('h-8 min-w-18 border-b border-line px-3 font-medium text-muted', numeric(c.type) ? 'text-right' : 'text-left')}>{c.name}</th>)}</tr>
          </thead>
          <tbody>
            {result.rows.map((row, i) => (
              <tr key={i} className="hover:bg-faint">
                {row.map((v, j) => {
                  const type = result.columns[j]?.type ?? '';
                  return <td key={j} className={cx('h-8 whitespace-nowrap border-b border-line px-3', v === null || nested(type) ? 'text-hint' : numeric(type) ? 'text-right text-ink' : 'text-ink')}>{v === null ? 'NULL' : cell(v)}</td>;
                })}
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
    // The query may change while the server answers: rows and errors of the old one are dropped, not shown under the new.
    const current = () => useConnection.getState().copySql === sql;
    try {
      const result = await preview(sql);
      if (current()) setShown(result);
    } catch (e) {
      if (current()) { setShown(null); useConnection.setState({ failed: (e as Error).message }); }
    }
    setPreviewing(false);
  };
  const refused = /didn't accept this user and password/i.test(failed);
  const host = new URL(address.url).host;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="flex items-center gap-2 font-mono text-ink"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-good" />{address.user}@{host}{address.database ? ` · ${address.database}` : ''}</span>
        <button type="button" className={link} onClick={() => useConnection.setState({ step: 'connect' })}>Change</button>
        <a className={link} href={`${address.url}/play`} target="_blank" rel="noreferrer" title="The server's own query page. It asks for the password itself.">Open in ClickHouse Play {external}</a>
        <button type="button" className={cx(linkMuted, 'ml-auto')} onClick={() => useConnection.setState({ step: 'closed' })}>Close</button>
      </div>
      <Explorer onTable={(t) => setSql(tableQuery(t))} />
      <form className="mt-4" onSubmit={(e) => { e.preventDefault(); if (ok) void run(() => copyFromClickHouse(sql, most)); }}>
        <textarea
          aria-label="ClickHouse query" value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} rows={3}
          placeholder="Click a table, or write a query: SELECT * FROM events WHERE day >= '2024-01-01'"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }}
          className="block min-h-[72px] w-full resize-y rounded border border-line bg-transparent px-3 py-2.5 font-mono text-[13px] leading-[1.5] text-ink placeholder:text-hint focus:border-accent focus:shadow-[0_0_0_2px_var(--color-accent-ring)] focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-muted">
          <button type="button" className={link} disabled={!sql.trim() || previewing} onClick={() => void look()} title={`Run the query on the server and show its first ${PREVIEW_ROWS} rows`}>{previewing ? 'Previewing…' : 'Preview'}</button>
          <button type="submit" className={primary} disabled={!sql.trim() || !ok}>Copy into the browser</button>
          <button type="button" className={link} disabled={!sql.trim()} onClick={() => void run(() => openLive(sql))} title="Leave the rows in ClickHouse: every chart is a query there">Open live</button>
          <label className="flex items-center gap-2 whitespace-nowrap">
            At most
            <input aria-label="Most rows to copy" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={cx(field, 'w-[104px] font-mono text-[13px] tabular-nums', !ok && 'border-bad')} />
            rows
          </label>
        </div>
        {failed && (
          <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 border-l-2 border-bad pl-3 text-[13px] text-bad">
            <span>{failed}{refused && !hasPassword() ? ' The password is kept only in the tab where it was typed, so this tab has none.' : ''}</span>
            {refused && <button type="button" className={link} onClick={() => useConnection.setState({ step: 'connect' })}>Enter the password…</button>}
          </div>
        )}
        <p className="mt-3 max-w-[68ch] text-[13px] leading-[1.5] text-muted">Copy: the rows come from your server straight to this tab, and from then on everything runs here, as with a file. Live: the rows stay in ClickHouse, and every chart and answer is a read-only query there, so any size works.</p>
        {shown && <PreviewTable result={shown} />}
      </form>
    </div>
  );
}

/** On the start page, while ClickHouse is chosen: the connect step, then the explorer. */
export function ClickHousePanel() {
  const step = useConnection((s) => s.step);
  const address = useConnection((s) => s.address);
  if (step === 'connect') return <ConnectStep />;
  if (step === 'explore' && address) return <ExploreStep />;
  return null;
}

/** Whether the start page shows the ClickHouse steps, and how wide they need it. */
export function useClickHouseStep(): 'closed' | 'connect' | 'explore' {
  const step = useConnection((s) => s.step);
  const address = useConnection((s) => s.address);
  return step === 'connect' ? 'connect' : step === 'explore' && address ? 'explore' : 'closed';
}

/** The ClickHouse card's controls on the start page: choose it, and the server it remembers. */
export function ChooseClickHouse() {
  const address = useConnection((s) => s.address);
  const choose = () => useConnection.setState({ step: useConnection.getState().status === 'ok' ? 'explore' : 'connect', failed: '' });
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4">
        <button type="button" className={link} onClick={choose}>Choose ClickHouse</button>
        {address && <span className="flex items-center gap-2 font-mono text-[13px] text-muted"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-good" />{address.user}@{new URL(address.url).host}</span>}
      </div>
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
