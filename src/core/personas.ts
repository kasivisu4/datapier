// Personas are starting Layouts. They never hide data from anyone or change a calculation.

export const PANEL_IDS = ['summary', 'dashboard', 'sql', 'spec', 'profile', 'privacy'] as const;
export type PanelId = (typeof PANEL_IDS)[number];
/** The Panels in the order of the tabs. */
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
  startPanel: PanelId;
}

export const PERSONA_IDS: PersonaId[] = ['analyst', 'risk', 'executive', 'data'];

export const PERSONAS: Record<PersonaId, Persona> = {
  analyst: { id: 'analyst', label: 'Analyst', description: 'Starts on the dashboard.', startPanel: 'dashboard' },
  risk: { id: 'risk', label: 'Risk', description: 'Starts on the summary: the findings, the checks and what is assumed.', startPanel: 'summary' },
  executive: { id: 'executive', label: 'Exec', description: 'A one-page summary in plain sentences.', startPanel: 'summary' },
  data: { id: 'data', label: 'Data', description: 'Starts in the SQL explorer.', startPanel: 'sql' },
};
