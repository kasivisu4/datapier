import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../app/store';
import { createShare, deleteShare, linkTo, listShares, PROVIDERS, signIn, signInOptions, useAccount, type ProviderId, type SavedShare } from '../app/cloud';
import { MAX_LINKS, MAX_MB } from '../core/share';
import { Button } from './primitives';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** @guide share 10 Make a link
 * 1. Click [[Share]] and sign in. Your data stays open meanwhile.
 * 2. Click [[Upload and create link]].
 *
 * Whoever opens it needs no account and gets a copy: their changes don't reach you, and your later ones don't reach them. You can have {{shareLinks}} links of up to {{shareMb}} each, after compression.
 */

/** @guide share 20 Delete a link
 * [[Your links]], in the same place, lists them all. Deleting one also removes the uploaded copy.
 */

/** Make a link to this dashboard, and manage the links made before. Opening a link never needs this. */
export function ShareDialog() {
  const open = useApp((s) => s.shareOpen);
  const user = useAccount((s) => s.user);
  const close = () => useApp.setState({ shareOpen: false });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Share" className="max-h-full w-full max-w-md overflow-y-auto rounded-xl border border-line bg-panel p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Share</h2>
          <button onClick={close} className="cursor-pointer text-muted hover:text-ink" aria-label="Close">✕</button>
        </div>
        {user ? <Links key={user.id} /> : <SignIn />}
      </div>
    </div>
  );
}

const Problem = ({ children }: { children: ReactNode }) => <p role="alert" className="mt-3 rounded-md bg-bad-soft px-3 py-2 text-xs text-bad">{children}</p>;

function SignIn() {
  const [options, setOptions] = useState<ProviderId[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    signInOptions().then(setOptions, (e) => setError(message(e)));
  }, []);
  return (
    <>
      <p className="mt-2 text-xs text-ink-2">Sign in to make a link, so that you can delete it later. People you send it to don't need an account, and your data stays loaded here while you sign in.</p>
      <div className="mt-4 flex flex-col gap-2">
        {PROVIDERS.filter((p) => options?.includes(p.id)).map((p) => (
          <Button key={p.id} onClick={() => { setError(''); signIn(p.id).catch((e) => setError(message(e))); }}>Continue with {p.label}</Button>
        ))}
      </div>
      {!options && !error && <p className="text-xs text-muted">Loading…</p>}
      {options?.length === 0 && <p className="text-xs text-ink-2">Sign-in isn't switched on yet, so links can't be made. Everything else works without an account.</p>}
      {error && <Problem>{error}</Problem>}
    </>
  );
}

function Links() {
  const built = useApp((s) => s.built && s.phase === 'ready');
  const [links, setLinks] = useState<SavedShare[] | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState('');
  const refresh = () => listShares().then(setLinks, (e) => setError(message(e)));
  useEffect(() => void refresh(), []);
  return (
    <>
      {built && (made ? <Made id={made} /> : <Create onMade={(id) => { setMade(id); void refresh(); }} />)}
      <h3 className="mt-5 text-xs font-semibold">Your links</h3>
      {error && <Problem>{error}</Problem>}
      {!links && !error && <p className="mt-1 text-xs text-muted">Loading…</p>}
      {links?.length === 0 && <p className="mt-1 text-xs text-muted">None yet.</p>}
      <ul className="mt-1 divide-y divide-line">
        {links?.map((l) => <LinkRow key={l.id} link={l} onDeleted={() => { if (made === l.id) setMade(null); setLinks((all) => all!.filter((x) => x.id !== l.id)); }} />)}
      </ul>
    </>
  );
}

function Create({ onMade }: { onMade: (id: string) => void }) {
  const fileName = useApp((s) => s.fileName);
  const profile = useApp((s) => s.profile);
  const [title, setTitle] = useState(fileName.replace(/\.[^.]+$/, ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async () => {
    setBusy(true);
    setError('');
    try {
      onMade(await createShare(title.trim()));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <label className="mt-3 block text-xs font-medium">Title
        <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className="mt-1 h-8 w-full rounded-md border border-line px-2 text-xs font-normal" />
      </label>
      <div className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">
        <p className="font-medium">This uploads a copy of your data.</p>
        <p className="mt-1 text-ink-2">
          All {profile?.rows.toLocaleString()} rows and {profile?.columns.length} columns of {fileName}, including columns no chart shows. Anyone with the link can open it and read every row, until you delete the link.
        </p>
        <p className="mt-1 text-ink-2">The copy is stored with Supabase, an online database service. The owner of this site can see it too.</p>
      </div>
      <p className="mt-2 text-[11px] text-muted">The link keeps the dashboard as it is now; later changes need a new link. Your prompts and model settings aren't shared. You can have {MAX_LINKS} links of up to {MAX_MB} MB each, after compression.</p>
      <Button type="submit" variant="primary" className="mt-3 w-full" disabled={busy || !title.trim()}>{busy ? 'Uploading…' : 'Upload and create link'}</Button>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}

function Made({ id }: { id: string }) {
  return (
    <div className="mt-3 rounded-md border border-line p-3">
      <p className="text-xs font-medium text-good">Your link is ready.</p>
      <div className="mt-2 flex gap-1.5">
        <input readOnly aria-label="Link" value={linkTo(id)} onFocus={(e) => e.target.select()} className="h-7 min-w-0 flex-1 rounded-md border border-line px-2 font-mono text-[11px]" />
        <CopyButton id={id} />
      </div>
    </div>
  );
}

function CopyButton({ id }: { id: string }) {
  const [said, setSaid] = useState('');
  return <Button size="sm" onClick={() => navigator.clipboard.writeText(linkTo(id)).then(() => setSaid('Copied'), () => setSaid("Couldn't copy"))}>{said || 'Copy link'}</Button>;
}

function LinkRow({ link, onDeleted }: { link: SavedShare; onDeleted: () => void }) {
  const [state, setState] = useState<'idle' | 'sure' | 'busy'>('idle');
  const [error, setError] = useState('');
  const remove = async () => {
    setState('busy');
    try {
      await deleteShare(link.id);
      onDeleted();
    } catch (e) {
      setError(message(e));
      setState('idle');
    }
  };
  return (
    <li className="py-2 text-xs">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <a href={linkTo(link.id)} target="_blank" rel="noreferrer" className="block truncate font-medium hover:underline">{link.title}</a>
          <p className="truncate text-[11px] text-muted">{link.fileName} · {new Date(link.createdAt).toLocaleDateString()}</p>
        </div>
        {state === 'idle' ? (
          <>
            <CopyButton id={link.id} />
            <Button size="sm" variant="ghost" aria-label={`Delete ${link.title}`} onClick={() => setState('sure')}>Delete</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="danger" disabled={state === 'busy'} onClick={() => void remove()}>{state === 'busy' ? 'Deleting…' : 'Delete link and data'}</Button>
            <Button size="sm" variant="ghost" disabled={state === 'busy'} onClick={() => setState('idle')}>Keep</Button>
          </>
        )}
      </div>
      {error && <Problem>{error}</Problem>}
    </li>
  );
}
