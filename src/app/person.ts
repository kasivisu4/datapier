// Who is signed in, the Workspace they are in and their role there, for the screens and the Tools. Only for showing the
// right buttons: the database checks every request again. It holds state and asks nobody: app/workspace.ts does that.
import { create } from 'zustand';
import { atLeast, may, type Act, type Role } from '../core/roles';
import type { MyInvite } from '../core/stores';

export interface Space { id: string; name: string; role: Role }

export const useAccount = create<{ user: { id: string; name: string } | null }>(() => ({ user: null }));

export const useWorkspace = create<{
  /** `out`: nobody is signed in. `choosing`: they are in no workspace yet. `failed`: nothing is known, and `problem` says why. */
  status: 'checking' | 'out' | 'choosing' | 'ready' | 'failed';
  spaces: Space[];
  current: Space | null;
  /** Asked to join these. */
  invites: MyInvite[];
  problem: string;
}>(() => ({ status: 'checking', spaces: [], current: null, invites: [], problem: '' }));

export const myRole = (): Role | null => useWorkspace.getState().current?.role ?? null;
export const iMay = (act: Act, how?: Parameters<typeof may>[2]) => may(myRole(), act, how);
/** Build is where drafts are made and checked, which a Viewer never sees. */
export const seesBuild = (role: Role | null | undefined) => !role || atLeast(role, 'analyst');
