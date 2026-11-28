// Edits: the one kind of change to the Brief or the Layout, and the one undo history over both.
import { reduceBrief, type BriefAction } from './brief';
import { reduceLayout, type Layout, type LayoutOp, type Tile } from './layout';
import type { Brief } from './types';

export type Edit =
  | { on: 'brief'; action: BriefAction }
  | { on: 'layout'; op: LayoutOp };

export interface Doc {
  brief: Brief;
  layout: Layout;
}

export interface DocHistory {
  present: Doc;
  past: Doc[];
}

const MAX_UNDO = 50;

/** The Tiles a Doc shows. Layout ops need them to target pack charts that were never stored. */
export type ResolveTiles = (doc: Doc) => Tile[];

export function reduceDoc(doc: Doc, edit: Edit, resolve: ResolveTiles): Doc {
  if (edit.on === 'brief') {
    const brief = reduceBrief(doc.brief, edit.action);
    return brief === doc.brief ? doc : { ...doc, brief };
  }
  const layout = reduceLayout(doc.layout, edit.op, resolve(doc));
  return layout === doc.layout ? doc : { ...doc, layout };
}

/** Apply edits as one undo step. Impact numbers are evidence, not edits, so they never create one. */
export function withHistory(h: DocHistory, edits: Edit[] | 'undo', resolve: ResolveTiles): DocHistory {
  if (edits === 'undo') {
    const prev = h.past.at(-1);
    if (!prev) return h;
    // A new version number, so anything keyed on it redraws.
    return { present: { ...prev, brief: { ...prev.brief, version: h.present.brief.version + 1 } }, past: h.past.slice(0, -1) };
  }
  const present = edits.reduce((d, e) => reduceDoc(d, e, resolve), h.present);
  if (present === h.present) return h;
  const evidenceOnly = edits.every((e) => e.on === 'brief' && e.action.type === 'impact');
  if (evidenceOnly) return { ...h, present };
  return { present, past: [...h.past, h.present].slice(-MAX_UNDO) };
}
