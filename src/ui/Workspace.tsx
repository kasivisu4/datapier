// The Workspace: the line in the menu that says which one is open and as whom, and its section of the settings, where an
// Owner manages people.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { saveNow } from '../app/autosave';
import { signOut } from '../app/cloud';
import { useAccount, useWorkspace } from '../app/person';
import { DEMO } from '../app/demo';
import { askToLeaveDemo } from '../app/leavingDemo';
import { loadWorkspaces, LOCAL, stores } from '../app/workspace';
import { may, ROLE_INFO, ROLES, type Role } from '../core/roles';
import type { Invite, Member } from '../core/stores';
import { run } from '../tools';
import { Avatar } from './People';
import { useDot } from './Presence';
import { InviteRow, NewWorkspace, Problem, useAct } from './Welcome';
import { AuditLog, DeleteWorkspace, ProductsSettings } from './Versions';
import { Button, cx, useDismiss } from './primitives';
import { field } from './startStyle';

/** @guide workspace 10 Invite people
 * An Owner invites people in [[Settings]], under [[Workspace]]: type their email address, choose a role, and tell them to sign in with that address. DataPier sends no email.
 *
 * | Role | May |
 * | --- | --- |
 * | Viewer | Work on their own data in Explore, and read what is published |
 * | Analyst | Also make drafts from their own data |
 * | Engineer | Also check any draft, and publish |
 * | Owner | Also manage people, and take back what was published |
 *
 * Each can do what the ones before it can. A change, or removing someone, counts from their next request on. There is always an Owner: the last one can't leave.
 */

/** @guide workspace 20 More than one workspace
 * Your name at the bottom of the menu lists the workspaces you are in, and invitations to others. Each keeps its own saved work. [[Sign out]] is there too: your work stays in this browser for when you sign in again, and nobody else who signs in here sees it.
 */

/** The page starts again, so that nothing of one person or workspace is left on screen for the next. */
export async function leaveAccount() { await saveNow().catch(() => {}); await signOut(); location.reload(); }
/** `loadWorkspaces` starts the page again when the workspace is another one. */
async function openSpace(id: string) { await saveNow().catch(() => {}); await loadWorkspaces(id); }

/** At the foot of the menu: who is signed in and where. Its menu goes to another workspace, or out. */
export function AccountLine({ wide, onGo }: { wide: boolean; onGo: () => void }) {
  const user = useAccount((s) => s.user), { current, spaces, invites } = useWorkspace();
  const [open, setOpen] = useState(false), [making, setMaking] = useState(false);
  const close = () => { setOpen(false); setMaking(false); };
  const box = useDismiss<HTMLDivElement>(open, close);
  if (!user || !current) return null;
  const item = 'flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px] text-ink-2 hover:bg-wash hover:text-ink';
  return (
    <div ref={box} className="relative">
      <button onClick={() => (open ? close() : setOpen(true))} aria-expanded={open} aria-label={`${current.name}. ${user.name}, ${ROLE_INFO[current.role].label}`} title={wide ? undefined : `${current.name} · ${user.name}`} className={cx('relative flex w-full cursor-pointer items-center gap-2.5 rounded-lg text-left hover:bg-wash', wide ? 'h-11 px-2' : 'h-9 justify-center')}>
        <Avatar person={user} size={24} />
        {wide && <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium leading-4 text-ink">{current.name}</span><span className="block truncate text-[12px] leading-4 text-muted">{user.name} · {ROLE_INFO[current.role].label}</span></span>}
        {!!invites.length && <span aria-label={`${invites.length} ${invites.length === 1 ? 'invitation' : 'invitations'}`} className={cx('h-1.5 w-1.5 rounded-full bg-select', !wide && 'absolute right-1.5 top-1')} />}
      </button>
      {open && (
        <div role="dialog" aria-label="Workspaces and account" className="menu fixed bottom-14 left-2 z-50 w-72 max-w-[calc(100vw-16px)] p-1.5">
          <p className="px-2 pb-1 pt-1.5 text-[12px] text-muted">Workspaces</p>
          {spaces.map((s) => <button key={s.id} className={cx(item, s.id === current.id && 'font-medium text-ink')} aria-current={s.id === current.id || undefined} onClick={() => (s.id === current.id ? close() : void openSpace(s.id))}><span className="min-w-0 flex-1 truncate">{s.name}</span><span className="text-[12px] font-normal text-muted">{s.id === current.id ? 'Open' : ROLE_INFO[s.role].label}</span></button>)}
          {!!invites.length && <ul className="divide-y divide-line border-t border-line px-2">{invites.map((i) => <InviteRow key={i.id} invite={i} />)}</ul>}
          {making ? <NewWorkspace className="border-t border-line p-2" /> : !LOCAL && <button className={item} onClick={() => setMaking(true)}>New workspace…</button>}
          <div className="mt-1 border-t border-line pt-1">
            <button className={item} onClick={() => { close(); onGo(); void run('layout.openSettings', { section: 'workspace' }); }}>{may(current.role, 'member.manage') ? 'People and roles' : 'About this workspace'}</button>
            {!LOCAL && <button className={item} onClick={() => void leaveAccount()}>Sign out</button>}
            {DEMO && <button className={item} onClick={() => { close(); askToLeaveDemo(); }}>Leave the demo and sign in</button>}
          </div>
        </div>
      )}
    </div>
  );
}

const RoleSelect = ({ value, onChange, label, disabled }: { value: Role; onChange: (r: Role) => void; label: string; disabled?: boolean }) => (
  <select value={value} aria-label={label} disabled={disabled} title={ROLE_INFO[value].about} onChange={(e) => onChange(e.target.value as Role)} className="h-8 cursor-pointer rounded-md border border-line bg-panel px-2 text-[13px] disabled:cursor-default disabled:opacity-60">
    {ROLES.map((r) => <option key={r} value={r}>{ROLE_INFO[r].label}</option>)}
  </select>
);

/** The workspace's section of the settings. */
export function WorkspaceSettings() {
  const user = useAccount((s) => s.user), current = useWorkspace((s) => s.current);
  const [leaving, setLeaving] = useState(false);
  const { busy, error, act } = useAct();
  if (!user || !current) return null;
  return (
    <>
      <div className="flex items-center gap-3 text-[13px]">
        <Avatar person={user} />
        <div className="min-w-0 flex-1"><p className="truncate font-medium">{current.name}</p><p className="text-[12px] text-muted">{user.name} · {ROLE_INFO[current.role].label}. {ROLE_INFO[current.role].about}.</p></div>
        {!LOCAL && <Button size="sm" onClick={() => void leaveAccount()}>Sign out</Button>}
        {DEMO && <Button size="sm" onClick={askToLeaveDemo}>Sign in</Button>}
      </div>
      {LOCAL && <p className="text-[12px] text-muted">{DEMO ? 'This is the demo: nothing is uploaded, and all of it is gone when you reload or sign in.' : 'This copy of DataPier has no accounts. What a workspace keeps is gone when you reload.'}</p>}
      {may(current.role, 'member.manage') && <People key={current.id} workspace={current.id} me={user.id} />}
      {may(current.role, 'workspace.settings') && <OtherReviewer on={!!current.fourEyes} />}
      {may(current.role, 'version.withdraw') && <ProductsSettings />}
      {may(current.role, 'audit.read') && <AuditLog key={`log-${current.id}`} workspace={current.id} />}
      {!LOCAL && <div className="flex flex-wrap items-start gap-3">{leaving ? (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">Leave {current.name}? Only an Owner can let you back in.
          <Button size="sm" variant="danger" disabled={busy} onClick={() => void act(() => run('people.leave', {}))}>Leave</Button><Button size="sm" variant="ghost" onClick={() => setLeaving(false)}>Stay</Button>
        </div>
      ) : <Button size="sm" variant="danger" onClick={() => setLeaving(true)}>Leave this workspace…</Button>}
        {may(current.role, 'workspace.delete') && <DeleteWorkspace />}</div>}
      {error && <Problem>{error}</Problem>}
    </>
  );
}

/** @guide workspace 15 Require a different reviewer
 * By default someone may approve a draft they made, and readers are told so. An Owner can turn on [[Require a different reviewer]] in [[Settings]], under [[Workspace]]. From then on nobody can publish a draft they submitted or changed, Owners too. The database holds everyone to it, and turning it on or off leaves a line in the audit log.
 *
 * It needs two people who can publish. With only one, nobody can publish what that person made.
 */
function OtherReviewer({ on }: { on: boolean }) {
  const { busy, error, act } = useAct();
  return (
    <div>
      <label className="flex cursor-pointer items-start gap-2.5 text-[13px]"><input type="checkbox" checked={on} disabled={busy} onChange={(e) => void act(() => run('people.requireOtherReviewer', { on: e.target.checked }))} className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--color-button)]" />
        <span><span className="font-semibold">Require a different reviewer</span><span className="block text-[12px] text-muted">Nobody can publish a draft they submitted or changed, Owners too.</span></span></label>
      {error && <Problem>{error}</Problem>}
    </div>
  );
}

function People({ workspace, me }: { workspace: string; me: string }) {
  const [members, setMembers] = useState<Member[] | null>(null), [invites, setInvites] = useState<Invite[]>([]);
  const [said, setSaid] = useState(''), [removing, setRemoving] = useState('');
  const { busy, error, act } = useAct();
  const look = useCallback(async () => {
    const m = stores().metadata, [people, asked] = await Promise.all([m.listMembers(workspace), m.listInvites(workspace)]);
    setMembers(people); setInvites(asked);
  }, [workspace]);
  useEffect(() => { void act(() => look().then(() => ({ ok: true }), (e: Error) => ({ ok: false, error: e.message }))); }, [look]);
  /** Does it, then shows what is there now, and what my own role became. */
  const change = async (doing: () => Promise<{ ok: boolean; error?: string }>, done: string) => {
    setSaid('');
    const ok = await act(doing);
    if (ok) setSaid(done);
    await look().catch(() => {});
    if (ok) void loadWorkspaces();
    return ok;
  };
  const owners = members?.filter((m) => m.role === 'owner').length ?? 0, dot = useDot();
  return (
    <div>
      <h3 className="text-[13px] font-semibold">People</h3>
      {!members && !error && <p className="mt-2 text-[13px] text-muted" role="status">Loading…</p>}
      <ul className="mt-1 divide-y divide-line" aria-label="People">
        {members?.map((m) => {
          const last = m.role === 'owner' && owners === 1;
          return (
            <li key={m.userId} className="flex min-h-12 flex-wrap items-center gap-3 py-2 text-[13px]">
              <Avatar person={{ id: m.userId, name: m.name }} size={24} presence={dot(m.userId)} />
              <span className="min-w-0 flex-1 truncate">{m.name}{m.userId === me && <span className="text-muted"> (you)</span>}</span>
              {removing === m.userId ? (
                <span className="flex flex-wrap items-center gap-2">Remove {m.name}? They lose access at once.
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void change(() => run('people.remove', { person: m.userId }), `${m.name} was removed.`).then(() => setRemoving(''))}>Remove</Button><Button size="sm" variant="ghost" onClick={() => setRemoving('')}>Keep</Button>
                </span>
              ) : (
                <>
                  {last && <span className="text-[12px] text-muted">The only Owner</span>}
                  {!last && <RoleSelect value={m.role} label={`Role of ${m.name}`} disabled={busy} onChange={(role) => void change(() => run('people.setRole', { person: m.userId, role }), `${m.name} is now ${ROLE_INFO[role].label}.`)} />}
                  {m.userId !== me && <Button size="sm" variant="ghost" aria-label={`Remove ${m.name}`} disabled={busy} onClick={() => setRemoving(m.userId)}>Remove</Button>}
                </>
              )}
            </li>
          );
        })}
        {invites.map((i) => (
          <li key={i.id} className="flex min-h-12 items-center gap-3 py-2 text-[13px]">
            <span aria-hidden className="h-6 w-6 shrink-0 rounded-full border border-dashed border-edge" />
            <span className="min-w-0 flex-1 truncate">{i.email}<span className="block text-[12px] text-muted">Invited as {ROLE_INFO[i.role].label}. Not joined yet</span></span>
            <Button size="sm" variant="ghost" aria-label={`Cancel the invitation to ${i.email}`} disabled={busy} onClick={() => void change(() => run('people.cancelInvite', { invite: i.id }), `The invitation to ${i.email} was canceled.`)}>Cancel</Button>
          </li>
        ))}
      </ul>
      {!LOCAL && <InviteForm busy={busy} onInvite={(email, role) => change(() => run('people.invite', { email, role }), `${email} can join now. Ask them to sign in to DataPier with that address: nothing is sent to them.`)} />}
      {said && <p role="status" className="mt-3 text-[13px] text-ink-2">{said}</p>}
      {error && <Problem>{error}</Problem>}
    </div>
  );
}

function InviteForm({ busy, onInvite }: { busy: boolean; onInvite: (email: string, role: Role) => Promise<boolean> }) {
  const [email, setEmail] = useState(''), [role, setRole] = useState<Role>('viewer');
  const send = async (e: FormEvent) => { e.preventDefault(); if (await onInvite(email.trim(), role)) setEmail(''); };
  return (
    <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => void send(e)}>
      <input type="email" required aria-label="Email address to invite" placeholder="name@company.com" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className={cx(field, 'min-w-48 flex-1 bg-panel')} />
      <RoleSelect value={role} label="Role for the invitation" onChange={setRole} />
      <Button type="submit" disabled={busy || !email.trim()}>Invite</Button>
      <p className="w-full text-[12px] text-muted">{ROLE_INFO[role].label}: {ROLE_INFO[role].about}.</p>
    </form>
  );
}
