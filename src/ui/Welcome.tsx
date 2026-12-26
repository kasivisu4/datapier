// Before anything else: signing in, then a workspace to be in. The app itself starts only after both.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { PROVIDERS, signIn, signInOptions, type ProviderId } from '../app/cloud';
import { startDemo } from '../app/demo';
import { useAccount, useWorkspace } from '../app/person';
import { loadWorkspaces } from '../app/workspace';
import { ROLE_INFO } from '../core/roles';
import { productIdIn, shareIdIn } from '../core/share';
import type { MyInvite } from '../core/stores';
import { run } from '../tools';
import { TAGLINE, Wordmark } from './People';
import { leaveAccount } from './Workspace';
import { Button } from './primitives';
import { field, fieldLabel, linkMuted, primary } from './startStyle';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const Problem = ({ children }: { children: ReactNode }) => <p role="alert" className="mt-4 border-l-2 border-bad pl-3 text-[13px] text-bad">{children}</p>;

/** What nobody signed in, or someone in no workspace yet, sees instead of the app. */
export function Welcome() {
  const { status, problem } = useWorkspace();
  return (
    <main className="flex h-full items-center justify-center overflow-y-auto p-4">
      <div className="card w-full max-w-[400px] p-6">
        <p className="text-[19px] leading-none"><Wordmark /></p>
        {status === 'out' ? <SignIn /> : status === 'choosing' ? <Choose /> : status === 'failed' ? (
          <>
            <h1 className="mt-6 text-[16px] font-semibold">Your workspace couldn't be opened</h1>
            <Problem>{problem}</Problem>
            <div className="mt-5 flex items-center gap-4"><button className={primary} onClick={() => void loadWorkspaces()}>Try again</button><button className={linkMuted} onClick={() => void leaveAccount()}>Sign out</button></div>
          </>
        ) : <p className="mt-6 text-[13px] text-muted" role="status">Opening your workspace…</p>}
      </div>
    </main>
  );
}

function SignIn() {
  // Someone sent a link came for that dashboard, which the demo doesn't have.
  const shared = !!shareIdIn(location.hash) || !!productIdIn(location.hash);
  return (
    <>
      <h1 className="mt-6 text-[20px] font-semibold leading-[1.25] tracking-[-0.025em]">{shared ? 'A dashboard was shared with you' : TAGLINE}</h1>
      <p className="mt-2 text-[13px] text-ink-2">{shared ? 'Sign in to open it.' : 'Sign in to start.'}</p>
      <SignInButtons className="mt-5" />
      {!shared && (
        <>
          <Button className="mt-2 h-10 w-full" aria-describedby="demo-about" onClick={startDemo}>Try the demo</Button>
          <p id="demo-about" className="mt-2 text-[12px] text-muted">Made-up data, no account. Nothing you do there is kept.</p>
        </>
      )}
      <p className="mt-5 border-t border-line pt-4 text-[12px] leading-[1.5] text-muted">Your data stays in this browser until you publish or share it. Your account keeps your dashboards: column names, charts, filters and the words on them.</p>
    </>
  );
}

/** The ways to sign in that are switched on. Each opens a window of its own, so nothing here is lost. */
export function SignInButtons({ className }: { className?: string }) {
  const [options, setOptions] = useState<ProviderId[] | null>(null);
  const [error, setError] = useState('');
  const look = () => { setError(''); signInOptions().then(setOptions, (e) => setError(message(e))); };
  useEffect(look, []);
  return (
    <div className={className}>
      <div className="flex flex-col gap-2">
        {PROVIDERS.filter((p) => options?.includes(p.id)).map((p) => (
          <Button key={p.id} variant="primary" className="h-10" onClick={() => { setError(''); signIn(p.id).catch((e) => setError(message(e))); }}>Continue with {p.label}</Button>
        ))}
      </div>
      {!options && !error && <p className="text-[13px] text-muted" role="status">Loading…</p>}
      {options?.length === 0 && <p className="text-[13px] text-ink-2">Sign-in isn't switched on for this site yet. Ask whoever runs it.</p>}
      {error && <><Problem>{error}</Problem>{!options && <button className={linkMuted} onClick={look}>Try again</button>}</>}
    </div>
  );
}

function Choose() {
  const name = useAccount((s) => s.user?.name ?? '');
  const invites = useWorkspace((s) => s.invites);
  const [making, setMaking] = useState(!invites.length);
  return (
    <>
      <h1 className="mt-6 text-[20px] font-semibold leading-[1.25] tracking-[-0.025em]">{making ? 'Name your workspace' : 'You are invited'}</h1>
      {making ? (
        <>
          <p className="mt-2 text-[13px] text-ink-2">It is your team's place in DataPier. You can invite people later.</p>
          <NewWorkspace className="mt-5" start={name.includes('@') ? '' : `${name}'s team`.slice(0, 100)} />
        </>
      ) : <ul className="mt-4 divide-y divide-line">{invites.map((i) => <InviteRow key={i.id} invite={i} />)}</ul>}
      <div className="mt-5 flex items-center justify-between gap-4 border-t border-line pt-3 text-[12px] text-muted">
        <span className="min-w-0 truncate">Signed in as {name}</span>
        <span className="flex gap-4">
          {!!invites.length && <button className={linkMuted} onClick={() => setMaking(!making)}>{making ? 'See invitations' : 'Make my own'}</button>}
          <button className={linkMuted} onClick={() => void leaveAccount()}>Sign out</button>
        </span>
      </div>
    </>
  );
}

/** One action with its own busy state and what went wrong. */
export function useAct() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const act = async (doing: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true); setError('');
    const r = await doing();
    setBusy(false);
    if (!r.ok) setError(r.error ?? 'It didn\'t work.');
    return r.ok;
  };
  return { busy, error, act };
}

export function NewWorkspace({ start = '', className, onMade }: { start?: string; className?: string; onMade?: () => void }) {
  const [name, setName] = useState(start);
  const { busy, error, act } = useAct();
  const make = async (e: FormEvent) => { e.preventDefault(); if (await act(() => run('people.createWorkspace', { name: name.trim() }))) onMade?.(); };
  return (
    <form onSubmit={(e) => void make(e)} className={className}>
      <label className={fieldLabel} htmlFor="workspace-name">Name</label>
      <input id="workspace-name" autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} className={field} />
      <button type="submit" className={`${primary} mt-4 w-full`} disabled={busy || !name.trim()}>{busy ? 'Making it…' : 'Create workspace'}</button>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}

export function InviteRow({ invite, onJoined }: { invite: MyInvite; onJoined?: () => void }) {
  const { busy, error, act } = useAct();
  return (
    <li className="py-3 text-[13px]">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{invite.workspace}</p>
          <p className="text-[12px] text-muted">From {invite.from} · as {ROLE_INFO[invite.role].label}</p>
        </div>
        <Button variant="primary" disabled={busy} onClick={() => void act(() => run('people.join', { invite: invite.id })).then((ok) => ok && onJoined?.())}>{busy ? 'Joining…' : 'Join'}</Button>
      </div>
      {error && <Problem>{error}</Problem>}
    </li>
  );
}
