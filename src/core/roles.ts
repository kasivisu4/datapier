// Who may do what in a Workspace. This table is the one place it is said: the stores follow it, and the screens read it
// to show the right buttons. The database checks again, because a browser can't be trusted alone (ADR 0004). Pure.

/** Each can do everything the ones before it can. */
export const ROLES = ['viewer', 'analyst', 'engineer', 'owner'] as const;
export type Role = (typeof ROLES)[number];

/** As people read them, where one is chosen or shown. */
export const ROLE_INFO: Record<Role, { label: string; about: string }> = {
  viewer: { label: 'Viewer', about: 'Reads what is published and asks questions. Never sees a draft' },
  analyst: { label: 'Analyst', about: 'Makes drafts from their own data' },
  engineer: { label: 'Engineer', about: 'Checks any draft, and publishes' },
  owner: { label: 'Owner', about: 'Also manages people, and what stays published' },
};

/** Who acts. What an app says of itself: a server can only tell which person was signed in. */
export const ACTOR_KINDS = ['person', 'agent', 'system'] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

interface Rule {
  /** The least role that may. */
  least: Role;
  /** The least role that may when the draft is their own. */
  own?: Role;
  /** Never done by an agent. */
  personOnly?: true;
}

export const MAY = {
  /** Their own work in Explore, which nobody else sees. */
  'work.save': { least: 'viewer' },
  'version.read': { least: 'viewer' },
  'draft.read': { least: 'engineer', own: 'analyst' },
  'draft.create': { least: 'analyst', personOnly: true },
  'draft.save': { least: 'engineer', own: 'analyst' },
  'draft.submit': { least: 'engineer', own: 'analyst', personOnly: true },
  'draft.delete': { least: 'owner', own: 'analyst', personOnly: true },
  /** Says something may be wrong. An agent's flag is only a suggestion. */
  'flag.raise': { least: 'engineer', own: 'analyst' },
  'review.record': { least: 'engineer', personOnly: true },
  'flag.resolve': { least: 'engineer', personOnly: true },
  /** A reader's question to the people who check the data. */
  'question.send': { least: 'viewer', personOnly: true },
  'question.answer': { least: 'engineer', personOnly: true },
  /** Comments on what they can open. */
  'comment.add': { least: 'viewer', personOnly: true },
  'connection.list': { least: 'engineer', personOnly: true },
  /** Defines, changes and removes the workspace's shared measures. */
  'measure.manage': { least: 'engineer', personOnly: true },
  /** Keeps a raw source or Silver in the workspace, for its owner and Engineers. */
  'dataset.register': { least: 'analyst', personOnly: true },
  'dataset.remove': { least: 'engineer', own: 'analyst', personOnly: true },
  /** Says what a Data Product's data has to be like. */
  'contract.set': { least: 'engineer', personOnly: true },
  'version.publish': { least: 'engineer', personOnly: true },
  /** Says until when what is published is current. */
  'product.expiry': { least: 'engineer', personOnly: true },
  'version.withdraw': { least: 'owner', personOnly: true },
  'version.purge': { least: 'owner', personOnly: true },
  'product.public': { least: 'owner', personOnly: true },
  'error.override': { least: 'owner', personOnly: true },
  'workspace.settings': { least: 'owner', personOnly: true },
  'member.manage': { least: 'owner', personOnly: true },
  'audit.read': { least: 'owner' },
  'workspace.delete': { least: 'owner', personOnly: true },
} as const satisfies Record<string, Rule>;
export type Act = keyof typeof MAY;

export const isRole = (v: unknown): v is Role => (ROLES as readonly unknown[]).includes(v);
export const atLeast = (role: Role, least: Role) => ROLES.indexOf(role) >= ROLES.indexOf(least);

/** Whether a member may. No role, as for someone who was removed, may do nothing. */
export function may(role: Role | null | undefined, act: Act, { own = false, by = 'person' }: { own?: boolean; by?: ActorKind } = {}): boolean {
  const rule: Rule = MAY[act];
  if (!role || !isRole(role) || (rule.personOnly && by !== 'person')) return false;
  return atLeast(role, rule.least) || (own && !!rule.own && atLeast(role, rule.own));
}

/** Whether giving `userId` this role, or none, would leave nobody in charge. */
export const leavesNoOwner = (members: { userId: string; role: Role }[], userId: string, role: Role | null) =>
  role !== 'owner' && !members.some((m) => m.role === 'owner' && m.userId !== userId);
