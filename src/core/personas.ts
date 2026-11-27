// Personas are starting Layouts. They never hide data from anyone or change a calculation.

export type PanelId = 'summary' | 'dashboard' | 'trust' | 'sql' | 'spec' | 'profile' | 'privacy';
export type PersonaId = 'analyst' | 'risk' | 'executive' | 'data';

export interface Persona {
  id: PersonaId;
  label: string;
  description: string;
  startPanel: PanelId;
  showBrief: boolean;
  showChat: boolean;
}

export const PERSONAS: Record<PersonaId, Persona> = {
  analyst: { id: 'analyst', label: 'Analyst', description: 'Brief, dashboard and chat side by side.', startPanel: 'dashboard', showBrief: true, showChat: true },
  risk: { id: 'risk', label: 'Risk', description: 'Starts on what is assumed, confirmed and checked.', startPanel: 'trust', showBrief: true, showChat: true },
  executive: { id: 'executive', label: 'Exec', description: 'A one-page summary in plain sentences.', startPanel: 'summary', showBrief: false, showChat: false },
  data: { id: 'data', label: 'Data', description: 'Starts in the SQL explorer.', startPanel: 'sql', showBrief: true, showChat: false },
};
