import type { Brief, BriefField, QuestionMode } from './types';

/** @guide brief 20 How much DataPier asks
 * Choose it next to [[Questions]], in [[Settings]] under [[Model]]:
 *
 * {{modes}}
 */

export const HYBRID_LIMIT = 3;

/** The Question modes as people see them. `asks` and `title` must say what `pickQuestions` and `needsApproval` do. */
export const MODES: { id: QuestionMode; label: string; asks: string; title: string }[] = [
  { id: 'hybrid', label: 'Hybrid', asks: `Up to ${HYBRID_LIMIT} questions, about what changes your numbers`, title: 'Changes to charts apply now; changes to what numbers mean wait for your OK' },
  { id: 'auto', label: 'Auto', asks: 'None', title: 'Everything applies now; changes to meaning stay marked as assumptions' },
  { id: 'grill', label: 'Grill', asks: 'About everything not settled', title: 'Every change waits for your OK' },
];

/** Differences smaller than this are not worth a question in Hybrid mode. */
export const MIN_SPREAD: Record<string, number> = { '%': 0.1, count: 1, $: 1 };

/**
 * Which fields to ask about, most consequential first.
 * Hybrid: up to 3 fields that change a number. Grill: every unsettled field. Auto: none.
 */
export function pickQuestions(brief: Brief, mode: QuestionMode, skipped: ReadonlySet<string> = new Set()): BriefField[] {
  if (mode === 'auto') return [];
  const unsettled = brief.order
    .map((id) => brief.fields[id])
    .filter((f) => f.status !== 'confirmed' && !skipped.has(f.id) && f.options.length > 1);

  const ranked = [...unsettled].sort((a, b) => score(b) - score(a));
  if (mode === 'grill') return ranked;
  return ranked.filter((f) => f.affectsNumbers && (f.impact == null || f.impact.spread >= (MIN_SPREAD[f.impact.unit] ?? 0))).slice(0, HYBRID_LIMIT);
}

function score(f: BriefField): number {
  const spread = f.impact ? normalise(f.impact.spread, f.impact.unit) : 0.5;
  return (f.affectsNumbers ? 10 : 0) + (f.status === 'open' ? 5 : 0) + spread;
}

// Put percentage points and counts on a rough common scale for ordering only.
function normalise(spread: number, unit: string): number {
  return unit === '%' ? spread : Math.log10(1 + Math.abs(spread)) / 2;
}

export type Step = 'load' | 'profile' | 'draft' | 'ask' | 'build' | 'check' | 'explore';

/** Fixed rules decide what happens next; no model is involved. */
export function nextStep(s: {
  loaded: boolean;
  profiled: boolean;
  drafted: boolean;
  pendingQuestions: number;
  built: boolean;
  checked: boolean;
}): Step {
  if (!s.loaded) return 'load';
  if (!s.profiled) return 'profile';
  if (!s.drafted) return 'draft';
  if (s.pendingQuestions > 0) return 'ask';
  if (!s.built) return 'build';
  if (!s.checked) return 'check';
  return 'explore';
}
