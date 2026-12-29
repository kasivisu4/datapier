// Threads on a Data Product and its charts, chart cards in comments, @mentions and the notifications they make.
// A card is a chart's settings and filters, never its rows: there is no place in it for a result. Pure: no DOM, no I/O.
import type { Filter } from './filter';
import { s } from './schema';
import { filter, patch } from './share';
import type { ChartPatch } from './chartSpec';
import type { Person } from './stores';

export const MAX_COMMENT = 4000;
export const MAX_MENTIONS = 20;
/** In one thread, the first one too. */
export const MAX_COMMENTS = 500;
/** How many notifications the bell lists. Older ones are still counted until they are read. */
export const MAX_NOTICES = 50;

/** What a card holds of a chart. */
export interface CardContent { title: string; spec: ChartPatch; /** The dashboard's filters when it was attached. */ filters: Filter[] }

const card = s.object({ title: s.string({ maxLength: 200 }), spec: patch, filters: s.array(filter, { maxItems: 100 }) });
/** For the database to check by (supabase/migrations). */
export const DISCUSSION_SCHEMAS = { card: card.json };

export class DiscussionError extends Error {}

/** A card as it may be stored. Throws on anything the schema doesn't list, so rows can't ride along. */
export function readCard(json: unknown): CardContent {
  const r = card.parse(json);
  if (!r.ok) throw new DiscussionError(`This chart can't be attached: ${r.error}`);
  // As the database limits it.
  if (JSON.stringify(r.value).length > 90_000) throw new DiscussionError("This chart can't be attached: it is too large. Narrow its filters.");
  return r.value as CardContent;
}

export function readComment(text: unknown): string {
  const said = typeof text === 'string' ? text.trim() : '';
  if (!said || [...said].length > MAX_COMMENT) throw new DiscussionError(`Write a comment of up to ${MAX_COMMENT.toLocaleString('en-US')} characters.`);
  return said;
}

/** What became of the version a card is of. `deleted`: a draft that is gone. */
export type CardState = 'draft' | 'published' | 'withdrawn' | 'purged' | 'deleted';

export interface CommentCard {
  version: number;
  /** It was attached from a draft. */
  draft: boolean;
  state: CardState;
  /** Left out for someone who can't open that version. */
  content?: CardContent;
}

export interface Comment { id: string; by: Person; at: string; text: string; /** The members it mentions, by ID. */ mentions: string[]; card?: CommentCard }

export interface Thread {
  id: string;
  productId: string;
  /** The Tile it is on, or null for the Data Product itself. */
  chart: string | null;
  /** The version that was open when it was started. */
  version: number;
  /** That version is still a draft, so only those who can read it see the thread. */
  draft: boolean;
  comments: Comment[];
}

export const NOTICE_KINDS = ['mention', 'reply', 'promoted', 'published'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export interface Notice {
  id: string;
  kind: NoticeKind;
  productId: string;
  productTitle: string;
  version: number;
  /** The version is still a draft. */
  draft: boolean;
  by: Person;
  at: string;
  read: boolean;
  threadId?: string;
  chart?: string;
  /** The start of the comment. */
  text?: string;
}

export interface Notices { unread: number; items: Notice[] }

/** A new thread, or a reply to one. `version`: the one that is open. */
export interface CommentAt { version: number; thread?: string; chart?: string }
export interface NewComment { text: string; mentions?: string[]; card?: CardContent }

// ---------- Mentions ----------

/** `@Name` as a comment writes it: not part of a longer word or an email address. */
const boundary = /[\p{L}\p{N}_]/u;

/** The people a comment names with @. The longest name wins, so "@Ana Lima" isn't "@Ana". */
export function mentionedIn<T extends Person>(text: string, people: readonly T[]): T[] {
  const found = new Set<T>(), lower = text.toLowerCase(), byLength = [...people].sort((a, b) => b.name.length - a.name.length);
  for (let at = lower.indexOf('@'); at >= 0; at = lower.indexOf('@', at + 1)) {
    if (at > 0 && boundary.test(text[at - 1])) continue;
    const who = byLength.find((p) => p.name && lower.startsWith(p.name.toLowerCase(), at + 1) && !boundary.test(text[at + 1 + p.name.length] ?? ''));
    if (who) found.add(who);
  }
  return [...found];
}

/** The mention being typed at the caret, if any: where its @ is and what was typed after it. */
export function typingMention(text: string, caret: number): { start: number; query: string } | null {
  const m = text.slice(0, caret).match(/(?:^|[^\p{L}\p{N}_])@([^@\n]{0,60})$/u);
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
}

/** Who fits what was typed: a name, or a word of one, starts with it. */
export const offered = <T extends Person>(query: string, people: readonly T[]): T[] => {
  const q = query.toLowerCase();
  return people.filter((p) => p.name.toLowerCase().startsWith(q) || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))).slice(0, 6);
};

export function completeAt(text: string, caret: number, start: number, name: string): { text: string; caret: number } {
  const insert = `@${name} `;
  return { text: text.slice(0, start) + insert + text.slice(caret).replace(/^ /, ''), caret: start + insert.length };
}
