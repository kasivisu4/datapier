// Personas are starting Layouts. They never hide data from anyone or change a calculation.
import type { ChapterId } from './chapters';

export const PANEL_IDS = ['summary', 'dashboard', 'sql', 'spec', 'profile', 'privacy'] as const;
export type PanelId = (typeof PANEL_IDS)[number];
/** The Panels in the order of the Tools menu (before persona reordering). */
export const PANELS: { id: PanelId; label: string; about: string }[] = [
  { id: 'dashboard', label: 'Dashboard', about: 'The charts and the headline numbers' },
  { id: 'summary', label: 'Summary', about: 'What stands out, the checks, and which definitions are still assumed' },
  { id: 'sql', label: 'SQL', about: 'Your own read-only queries on the file' },
  { id: 'profile', label: 'Profile', about: 'Every column, with its type, missing values and range' },
  { id: 'spec', label: 'Spec', about: 'The Mosaic spec behind each chart, to edit or export' },
  { id: 'privacy', label: 'Privacy', about: 'What has been sent, and to whom' },
];
export type PersonaId = 'analyst' | 'risk' | 'executive' | 'data';

export interface Persona {
  id: PersonaId;
  label: string;
  description: string;
  /** Legacy panel open for Tools / older flows. Chapters own the landing now. */
  startPanel: PanelId;
  /** First chapter after a file loads (before settle/check routing). */
  startChapter: ChapterId;
}

export const PERSONA_IDS: PersonaId[] = ['analyst', 'risk', 'executive', 'data'];

export const PERSONAS: Record<PersonaId, Persona> = {
  analyst: {
    id: 'analyst',
    label: 'Analyst',
    description: 'Lands on the settling desk: decisions beside the lead chart.',
    startPanel: 'dashboard',
    startChapter: 'settle',
  },
  risk: {
    id: 'risk',
    label: 'Risk',
    description: 'Lands on Understand, weighted to the failed check, then Settle.',
    startPanel: 'summary',
    startChapter: 'understand',
  },
  executive: {
    id: 'executive',
    label: 'Exec',
    description: 'A one-page summary desk after Understand and only the decisions that change the headline.',
    startPanel: 'summary',
    startChapter: 'understand',
  },
  data: {
    id: 'data',
    label: 'Data',
    description: 'Lands on Analyze, with SQL on the Brief’s view as a first-class suggestion.',
    startPanel: 'sql',
    startChapter: 'analyze',
  },
};
