// Chapters are the loaded document's stages. Persona picks the landing chapter and Tools order;
// nothing is locked, and going back does not throw away the Brief.

import type { Brief, CheckResult } from './types';
import type { PersonaId } from './personas';
import type { PanelId } from './personas';

export const CHAPTER_IDS = ['input', 'understand', 'settle', 'analyze', 'desk'] as const;
export type ChapterId = (typeof CHAPTER_IDS)[number];

export const CHAPTERS: { id: ChapterId; label: string }[] = [
  { id: 'input', label: 'Input' },
  { id: 'understand', label: 'Understand' },
  { id: 'settle', label: 'Settle' },
  { id: 'analyze', label: 'Analyze' },
  { id: 'desk', label: 'Desk' },
];

/** Panels that open in the chart pane (Tools). Not chapters. */
export type ToolPanel = PanelId;

/** Tools menu panel order by persona. Logs stay a separate sheet; every panel stays reachable. */
export const TOOLS_ORDER: Record<PersonaId, PanelId[]> = {
  executive: ['summary', 'privacy', 'profile', 'sql', 'spec', 'dashboard'],
  analyst: ['summary', 'profile', 'sql', 'spec', 'privacy', 'dashboard'],
  data: ['sql', 'spec', 'profile', 'privacy', 'summary', 'dashboard'],
  risk: ['summary', 'profile', 'privacy', 'sql', 'spec', 'dashboard'],
};

export function toolsFor(persona: PersonaId): PanelId[] {
  const order = TOOLS_ORDER[persona];
  // Keep every panel reachable; persona only reorders.
  const all: PanelId[] = ['summary', 'dashboard', 'sql', 'spec', 'profile', 'privacy'];
  return [...order, ...all.filter((id) => !order.includes(id))];
}

/** Fields that still need a person's Confirm (or Skip) before numbers are trusted. */
export function unsettledMeaning(brief: Brief) {
  return brief.order.map((id) => brief.fields[id]).filter((f) => f.affectsNumbers && f.status !== 'confirmed');
}

export function settleDone(brief: Brief, checks: CheckResult[]): boolean {
  const failed = checks.some((c) => c.status === 'failed');
  const open = unsettledMeaning(brief).length > 0;
  // A failed check still wants Settle; passed/unchecked with nothing open is done.
  return !open && !failed;
}

/**
 * After Understand, which chapter opens next. Rules only — a model may not skip Settle or change landing.
 * Persona only chooses Desk vs Analyze once Settle is clear.
 */
export function nextAfterUnderstand(persona: PersonaId, brief: Brief, checks: CheckResult[]): ChapterId {
  if (!settleDone(brief, checks) || unsettledMeaning(brief).length > 0 || checks.some((c) => c.status === 'failed')) {
    return 'settle';
  }
  if (persona === 'executive') return 'desk';
  if (persona === 'data') return 'analyze';
  if (persona === 'risk') return 'settle';
  return 'desk';
}

/** First chapter when a file finishes loading (after Understand has content). */
export function landingChapter(persona: PersonaId, brief: Brief, checks: CheckResult[]): ChapterId {
  // Always surface Understand briefly as content exists; landing jumps per persona once settle state is known.
  if (persona === 'executive') {
    return settleDone(brief, checks) && unsettledMeaning(brief).length === 0 ? 'desk' : 'understand';
  }
  if (persona === 'data') {
    // Builder lands on Analyze once Settle is clear; otherwise Settle (do not skip a failed check).
    if (unsettledMeaning(brief).length > 0 || checks.some((c) => c.status === 'failed')) return 'settle';
    return 'analyze';
  }
  if (persona === 'risk') return 'understand';
  // Analyst: settling desk (Settle + lead chart) — represented as settle when open, else desk.
  return unsettledMeaning(brief).length > 0 || checks.some((c) => c.status === 'failed') ? 'settle' : 'desk';
}

const PERSONA_KEY = 'datapier-persona';
const PERSONA_ASKED_KEY = 'datapier-persona-asked';

export function loadPersona(): PersonaId | null {
  try {
    const v = localStorage.getItem(PERSONA_KEY);
    if (v === 'analyst' || v === 'executive' || v === 'data' || v === 'risk') return v;
  } catch { /* ignore */ }
  return null;
}

export function savePersona(persona: PersonaId) {
  try {
    localStorage.setItem(PERSONA_KEY, persona);
    localStorage.setItem(PERSONA_ASKED_KEY, '1');
  } catch { /* ignore */ }
}

export function personaWasAsked(): boolean {
  try {
    return localStorage.getItem(PERSONA_ASKED_KEY) === '1' || loadPersona() != null;
  } catch {
    return false;
  }
}
