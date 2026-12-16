import { useEffect, useState } from 'react';
import { connect, forget, hasPassword, useConnection } from '../app/connection';
import { copyFromClickHouse, openLive, useApp } from '../app/store';
import { DEFAULT_COPY_ROWS } from '../core/clickhouse';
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

/** Where ClickHouse is and who signs in. Opened from the settings menu and the start page. */
export function ConnectionDialog() {
  const open = useConnection((s) => s.open);
  const address = useConnection((s) => s.address);
  const remember = useConnection((s) => s.remember);
  const [draft, setDraft] = useState({ url: '', user: '', database: '', remember: false });
  const [password, setPassword] = useState('');
  useEffect(() => {
    if (!open) return;
    setDraft({ url: address?.url ?? '', user: address?.user ?? '', database: address?.database ?? '', remember });
    setPassword('');
  }, [open, address, remember]);
  if (!open) return null;
  const close = () => useConnection.setState({ open: false });
  const held = hasPassword();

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
        <p className="mt-1 text-xs text-muted">Copy a query's rows from your ClickHouse into this tab, or open it live and leave them there. DataPier only reads, and the server must allow requests from this site. <a className="text-accent" href={`${import.meta.env.BASE_URL}docs/guide/data.html#from-clickhouse`} target="_blank" rel="noreferrer">What the admin must allow</a></p>

        <label className="mt-4 block text-xs font-medium">Server address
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

        <div className="mt-3"><ConnectionStatus /></div>
        <div className="mt-4 flex gap-2">
          <Button type="submit" variant="primary" disabled={!draft.url.trim()}>Connect</Button>
          {address && <Button type="button" onClick={() => { forget(); setPassword(''); }}>Forget</Button>}
        </div>
      </form>
    </div>
  );
}

/** On the start page: a query, how many rows, and the copy. */
export function FromClickHouse() {
  const address = useConnection((s) => s.address);
  const sql = useConnection((s) => s.copySql);
  const [limit, setLimit] = useState(DEFAULT_COPY_ROWS.toLocaleString('en-US'));
  const most = Number(limit.replace(/[,\s_]/g, ''));
  const ok = Number.isInteger(most) && most > 0;
  const setSql = (copySql: string) => useConnection.setState({ copySql });
  const failed = useConnection((s) => s.failed);
  // The page's own error line is at its foot, out of sight from here: a failed Copy or Open live says so under the query.
  const run = async (action: () => Promise<void>) => {
    useConnection.setState({ failed: '' });
    await action();
    useConnection.setState({ failed: useApp.getState().error ?? '' });
  };
  const refused = /didn't accept this user and password/i.test(failed);

  if (!address) {
    return (
      <div className="flex items-center gap-3">
        <Button onClick={() => useConnection.setState({ open: true })}>Connect to ClickHouse…</Button>
        <span className="text-xs text-muted">Copy the rows of one query into this tab.</span>
      </div>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ok) void run(() => copyFromClickHouse(sql, most)); }}>
      <textarea
        aria-label="ClickHouse query" value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} rows={3}
        placeholder="SELECT * FROM events WHERE day >= '2024-01-01'"
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }}
        className="w-full rounded-md border border-line bg-panel px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent"
      />
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-2">
        <Button type="submit" variant="primary" disabled={!sql.trim() || !ok}>Copy into the browser</Button>
        <Button type="button" disabled={!sql.trim()} onClick={() => void run(() => openLive(sql))} title="Leave the rows in ClickHouse: every chart is a query there">Open live</Button>
        <label className="flex items-center gap-2">
          at most
          <input aria-label="Most rows to copy" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className={cx('h-7 w-28 rounded-md border bg-panel px-2 text-ink outline-none focus:border-accent', ok ? 'border-line' : 'border-bad')} />
          rows
        </label>
        <button type="button" className="ml-auto cursor-pointer text-accent" onClick={() => useConnection.setState({ open: true })}>{address.user}@{new URL(address.url).host}</button>
      </div>
      {failed && (
        <div role="alert" className="mt-1.5 flex flex-wrap items-center gap-2 rounded-md bg-bad-soft px-2.5 py-1.5 text-xs text-bad">
          <span>{failed}{refused && !hasPassword() ? ' The password is kept only in the tab where it was typed, so this tab has none.' : ''}</span>
          {refused && <Button size="sm" onClick={() => useConnection.setState({ open: true })}>Enter the password…</Button>}
        </div>
      )}
      <p className="mt-1 text-xs text-muted">Copy: the rows come from your server straight to this tab, and from then on everything runs here, as with a file. Live: the rows stay in ClickHouse, and every chart and answer is a read-only query there, so any size works.</p>
    </form>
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
