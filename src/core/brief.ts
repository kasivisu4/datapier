import type { UsedMeasure } from './sharedMeasures';
import type { Brief, BriefField, Impact, SavedGrouping, Source } from './types';

/** @guide brief 0
 * Two people can read the same file and get different numbers, because they define them differently. The **Brief** writes those definitions down, and every chart is built from it. Open it from the line at the top of the dashboard, or under [[Review]] in Build.
 *
 * Each definition is:
 *
 * - **open**: nothing chosen yet;
 * - **assumed**: DataPier or an AI chose it, and you haven't agreed;
 * - **confirmed**: you agreed. Only you can do this, never an AI.
 */

export type BriefAction =
  | { type: 'draft'; fields: BriefField[] }
  /** A better draft that came later: it replaces what is assumed, never what a person chose or confirmed. */
  | { type: 'set'; id: string; value: string | null; by: Source; reason?: string; fingerprint?: string }
  /** Accept the current value. Only a user action can confirm. */
  | { type: 'confirm'; id: string; by: 'user'; fingerprint: string }
  /** Replace the saved groupings. They change which slices are offered, and no number. */
  | { type: 'groupings'; groupings: SavedGrouping[]; by: 'user' }
  /** Set the cleaning query that runs before the definitions, or take it away. */
  | { type: 'silver'; sql: string | null; by: 'user' }
  /** The shared measures it uses. */
  | { type: 'measures'; measures: UsedMeasure[]; by: 'user' }
  | { type: 'impact'; id: string; impact: Impact }
  /** The data changed: confirmed fields go back to assumed until re-confirmed. */
  | { type: 'dataChanged'; fingerprint: string };

/**
 * What is only assumed: a definition or column match with a value nobody agreed to. The one count for every screen, so
 * that Build, Brief and the line on trust say the same. `checked`: an Engineer checked it in the draft or version open.
 */
export const isAssumed = (f: { value: string | null } & ({ status: BriefField['status'] } | { confirmed: boolean }), checked = false): boolean =>
  f.value !== null && !checked && !('confirmed' in f ? f.confirmed : f.status === 'confirmed');
export const assumedWords = (n: number) => `${n} assumed ${n === 1 ? 'definition' : 'definitions'}`;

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
    case 'groupings': {
      const { groupings: was = [], ...rest } = brief;
      if (JSON.stringify(was) === JSON.stringify(action.groupings)) return brief;
      return { ...rest, version: brief.version + 1, ...(action.groupings.length ? { groupings: action.groupings } : {}) };
    }
    case 'silver': {
      const { silver: was, ...rest } = brief;
      if ((was ?? null) === action.sql) return brief;
      return { ...rest, version: brief.version + 1, ...(action.sql ? { silver: action.sql } : {}) };
    }
    case 'measures': {
      const { measures: was = [], ...rest } = brief;
      if (JSON.stringify(was) === JSON.stringify(action.measures)) return brief;
      return { ...rest, version: brief.version + 1, ...(action.measures.length ? { measures: action.measures } : {}) };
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

/** Whether going from one to the other changes the rows or what they mean, so that the view is made again. */
export const changesView = (a: Brief, b: Brief) => a.fields !== b.fields || a.silver !== b.silver || a.measures !== b.measures;

export const valueOf = (brief: Brief, id: string): string | null => brief.fields[id]?.value ?? null;

export function optionLabel(field: BriefField): string {
  if (field.value == null) return 'Not set';
  return field.options.find((o) => o.id === field.value)?.label ?? field.value;
}
