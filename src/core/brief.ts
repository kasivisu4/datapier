import type { Brief, BriefField, Impact, Source } from './types';

export type BriefAction =
  | { type: 'draft'; fields: BriefField[] }
  | { type: 'set'; id: string; value: string | null; by: Source; reason?: string; fingerprint?: string }
  /** Accept the current value. Only a user action can confirm. */
  | { type: 'confirm'; id: string; by: 'user'; fingerprint: string }
  | { type: 'impact'; id: string; impact: Impact }
  /** The data changed: confirmed fields go back to assumed until re-confirmed. */
  | { type: 'dataChanged'; fingerprint: string };

export const emptyBrief = (): Brief => ({ fields: {}, order: [], version: 0 });

function patch(brief: Brief, id: string, change: Partial<BriefField>): Brief {
  const field = brief.fields[id];
  if (!field) return brief;
  return {
    ...brief,
    version: brief.version + 1,
    fields: { ...brief.fields, [id]: { ...field, ...change } },
  };
}

export function reduceBrief(brief: Brief, action: BriefAction): Brief {
  switch (action.type) {
    case 'draft': {
      const fields: Record<string, BriefField> = {};
      for (const f of action.fields) {
        fields[f.id] = { ...f, status: f.value == null ? 'open' : 'assumed' };
      }
      return { fields, order: action.fields.map((f) => f.id), version: brief.version + 1 };
    }
    case 'set': {
      const field = brief.fields[action.id];
      if (!field) return brief;
      const known = action.value == null || field.kind === 'role' || field.options.some((o) => o.id === action.value);
      if (!known) return brief;
      return patch(brief, action.id, {
        value: action.value,
        source: action.by,
        reason: action.reason,
        note: undefined,
        status: action.value == null ? 'open' : action.by === 'user' ? 'confirmed' : 'assumed',
        confirmedOn: action.by === 'user' ? action.fingerprint : undefined,
      });
    }
    case 'confirm': {
      const field = brief.fields[action.id];
      if (!field || field.value == null) return brief;
      return patch(brief, action.id, {
        status: 'confirmed',
        source: 'user',
        confirmedOn: action.fingerprint,
        note: undefined,
      });
    }
    case 'impact':
      return {
        ...brief,
        fields: brief.fields[action.id]
          ? { ...brief.fields, [action.id]: { ...brief.fields[action.id], impact: action.impact } }
          : brief.fields,
      };
    case 'dataChanged': {
      let next = brief;
      for (const id of brief.order) {
        const f = next.fields[id];
        if (f.status === 'confirmed' && f.confirmedOn && f.confirmedOn !== action.fingerprint) {
          next = patch(next, id, {
            status: 'assumed',
            note: 'The data changed after you confirmed this. Check it still holds.',
          });
        }
      }
      return next;
    }
  }
}

/** Undo history around the Brief. Direct edits can always be undone. */
export interface BriefHistory {
  present: Brief;
  past: Brief[];
}

export function withHistory(h: BriefHistory, action: BriefAction | { type: 'undo' }): BriefHistory {
  if (action.type === 'undo') {
    const prev = h.past.at(-1);
    return prev ? { present: { ...prev, version: h.present.version + 1 }, past: h.past.slice(0, -1) } : h;
  }
  const present = reduceBrief(h.present, action);
  if (present === h.present) return h;
  // Impact numbers are evidence, not edits: they don't create undo steps.
  if (action.type === 'impact') return { ...h, present };
  return { present, past: [...h.past, h.present].slice(-50) };
}

export const valueOf = (brief: Brief, id: string): string | null => brief.fields[id]?.value ?? null;

export function optionLabel(field: BriefField): string {
  if (field.value == null) return 'Not set';
  return field.options.find((o) => o.id === field.value)?.label ?? field.value;
}
