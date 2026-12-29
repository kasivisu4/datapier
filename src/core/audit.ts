// One Audit event for each action in a Workspace. Its details are IDs, counts, hashes and fixed words, held to a list for
// each action: anything else is refused, and then the action doesn't happen (ADR 0004). Pure.
import { FLAG_KINDS, FLAG_SOURCES, SEVERITIES } from './flags';
import { ACTOR_KINDS, ROLES, type ActorKind, type Role } from './roles';
import { s, type Schema } from './schema';

/** What was acted on. */
export const TARGET_KINDS = ['workspace', 'member', 'invite', 'connection', 'measure', 'dataset', 'product', 'version'] as const;
export interface AuditTarget { kind: (typeof TARGET_KINDS)[number]; id: string; /** The number of the version. */ version?: number }

export interface AuditEvent {
  /** Its place in the workspace's sequence, from 1. A gap would show that one is missing. */
  seq: number;
  at: string;
  workspaceId: string;
  requestId: string;
  actor: { kind: ActorKind; /** Null for the system. */ id: string | null };
  roleAtTime: Role | null;
  action: AuditAction;
  target: AuditTarget;
  details: Record<string, string | number | boolean | string[]>;
}

/** An ID has no spaces, so that a sentence or a value from the data can't pass for one. */
const ID = /^[\w.:-]{1,100}$/;
const HASH = /^[0-9a-f]{64}$/;
const matching = (re: RegExp, what: string): Schema<string> => ({
  json: { type: 'string', pattern: re.source },
  parse: (v, path = '') => (typeof v === 'string' && re.test(v) ? { ok: true, value: v } : { ok: false, error: `${path} must be ${what}.` }),
});
const id = matching(ID, 'an ID'), hash = matching(HASH, 'a SHA-256');
const count = s.int({ min: 0 });
const yes = s.bool();
const role = s.oneOf(ROLES);
/** What a draft holds, counted. */
const held = { revision: count, charts: count, questions: count, columns: count, /** Columns that may say who someone is, which a person chose to include. */ personal: count, bytes: count, snapshots: s.array(hash, { maxItems: 20 }) };

/** What a check can be of. */
export const REVIEW_KINDS = ['definition', 'question', 'text'] as const;

const DETAILS = {
  'workspace.create': s.object({}),
  /** Whether a different person has to approve each version. */
  'workspace.settings': s.object({ fourEyes: yes }),
  'workspace.delete': s.object({ members: count, products: count, files: count }),
  'member.invite': s.object({ role }),
  'member.uninvite': s.object({}),
  'member.add': s.object({ role, invite: id }),
  'member.role': s.object({ from: role, to: role }),
  'member.remove': s.object({ role, left: yes }),
  'work.save': s.object({ charts: count, questions: count, columns: count }),
  'work.delete': s.object({}),
  'connection.add': s.object({}),
  'connection.remove': s.object({}),
  'measure.add': s.object({}),
  /** `products`: how many Data Products used it then, which the person was warned of. */
  'measure.change': s.object({ revision: count, products: count }),
  'measure.remove': s.object({ products: count }),
  'dataset.register': s.object({ layer: s.oneOf(['raw', 'silver', 'gold']), sources: count, columns: count, bytes: count }),
  'dataset.remove': s.object({ layer: s.oneOf(['raw', 'silver', 'gold']), files: count }),
  'draft.create': s.object(held),
  'draft.save': s.object({ ...held, checksDropped: count }),
  /** `releaseNote`: whether there is one. What it says is in the sign-off. */
  'draft.submit': s.object({ revision: count, releaseNote: yes, /** What the fixed checks found. */ errors: count, warnings: count }),
  'draft.return': s.object({ revision: count }),
  'draft.delete': s.object({ revision: count, files: count }),
  'review.record': s.object({ revision: count, kind: s.oneOf(REVIEW_KINDS), item: id, ok: yes }),
  'flag.raise': s.object({ flag: id, source: s.oneOf(FLAG_SOURCES), kind: s.oneOf(FLAG_KINDS), severity: s.oneOf(SEVERITIES) }),
  'flag.resolve': s.object({ flag: id }),
  /** The note is on the flag, where readers see it. */
  'flag.override': s.object({ flag: id, kind: s.oneOf(FLAG_KINDS) }),
  'question.send': s.object({ flag: id }),
  'question.answer': s.object({ flag: id, /** With a chart that is worked out again on each version. */ chart: yes }),
  'version.publish': s.object({ ...held, checks: count, ownWork: yes, /** One person submitted or wrote it, and published it. */ selfVerified: yes, /** Errors an Owner let through. */ overrides: count, /** The last day it is current. */ expires: matching(/^\d{4}-\d\d-\d\d$/, 'a day') }, ['expires']),
  'version.withdraw': s.object({}),
  'version.purge': s.object({ files: count, filesKept: count }),
  /** Who was mentioned and what was said stay in the thread. */
  'comment.add': s.object({ thread: id, comment: id, chart: yes, card: yes, mentions: count }),
  'contract.set': s.object({ revision: count, columns: count }),
  'contract.remove': s.object({}),
  /** Without `on`, it no longer expires. */
  'product.expiry': s.object({ on: matching(/^\d{4}-\d\d-\d\d$/, 'a day') }, ['on']),
  'product.public': s.object({ public: yes }),
} as const;
export type AuditAction = keyof typeof DETAILS;
export const AUDIT_ACTIONS = Object.keys(DETAILS) as AuditAction[];

export class AuditError extends Error {}

const event = s.object({
  seq: s.int({ min: 1 }), at: matching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/, 'a time'), workspaceId: id, requestId: id,
  actor: s.object({ kind: s.oneOf(ACTOR_KINDS), id }, ['id']), roleAtTime: role, action: s.oneOf(AUDIT_ACTIONS),
  target: s.object({ kind: s.oneOf(TARGET_KINDS), id, version: s.int({ min: 1 }) }, ['version']),
}, ['roleAtTime']);

/** An event as it may be written. Throws, naming the field, on anything not listed for its action. */
export function auditEvent(e: AuditEvent): AuditEvent {
  const { details, actor, roleAtTime, ...rest } = e;
  if ((actor.kind === 'system') !== (actor.id === null)) throw new AuditError("This can't be recorded: only the system acts without a person.");
  const head = event.parse({ ...rest, actor: actor.id === null ? { kind: actor.kind } : actor, ...(roleAtTime ? { roleAtTime } : {}) }, 'event');
  if (!head.ok) throw new AuditError(`This can't be recorded: ${head.error}`);
  const kept = (DETAILS[e.action] as Schema<AuditEvent['details']>).parse(details, 'details');
  if (!kept.ok) throw new AuditError(`This can't be recorded: ${kept.error}`);
  return structuredClone(e);
}
