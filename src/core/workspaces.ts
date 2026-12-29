// The three places in the app, and the Panels in them. A workspace changes what is on screen, never a number.

export const WORKSPACE_IDS = ['brief', 'build', 'explore'] as const;
export type WorkspaceId = (typeof WORKSPACE_IDS)[number];

/** In the order of the rail. */
export const WORKSPACES: { id: WorkspaceId; label: string; about: string }[] = [
  { id: 'brief', label: 'Brief', about: 'Read the dashboard, ask a question and get a short answer beside it' },
  { id: 'build', label: 'Build', about: 'Stand behind the numbers: review them, then look at columns, SQL and chart specs' },
  { id: 'explore', label: 'Explore', about: 'The dashboard, to change and arrange as you like' },
];

export const PANEL_IDS = ['summary', 'dashboard', 'datasets', 'sql', 'spec', 'profile', 'privacy'] as const;
export type PanelId = (typeof PANEL_IDS)[number];
/** The tabs of Build, in order. Two Panels aren't here: the dashboard, which is Explore, and privacy, which is a section of the settings. */
export const BUILD_PANELS: { id: Exclude<PanelId, 'dashboard' | 'privacy'>; label: string; about: string }[] = [
  { id: 'summary', label: 'Review', about: 'Rows kept, what each number means, and what needs a look' },
  { id: 'datasets', label: 'Datasets', about: 'The sources that are open and how they are combined, and the datasets of the workspace' },
  { id: 'profile', label: 'Schema', about: 'Every column, with its type, missing values and range, and which ones the numbers use' },
  { id: 'sql', label: 'SQL', about: 'Your own read-only queries on the file' },
  { id: 'spec', label: 'Spec', about: 'The Mosaic spec behind each chart, to edit or export' },
];

/** The sections of the settings page, in order. A new setting goes in one of these, or in a section added here. */
export const SETTINGS = [
  { id: 'workspace', label: 'Workspace', about: 'Your account, who else is here, and what is published' },
  { id: 'model', label: 'Model', about: 'Which model answers, and how much it may change without asking' },
  { id: 'data', label: 'Data', about: 'The data pack, opening other data, and the work saved in this browser' },
  { id: 'clickhouse', label: 'ClickHouse', about: 'The connection to your own server' },
  { id: 'privacy', label: 'Privacy', about: 'Where your data goes' },
  { id: 'appearance', label: 'Appearance', about: 'The theme and the chart colors' },
  { id: 'agents', label: 'AI agents', about: 'Let Claude and other agents use this tab, and predict with your own runner' },
  { id: 'sharing', label: 'Sharing', about: 'Your links' },
  { id: 'logs', label: 'Logs', about: 'Every request to the model and the database' },
] as const;
export type SettingsId = (typeof SETTINGS)[number]['id'];
export const SETTINGS_IDS = SETTINGS.map((s) => s.id);

/** What is on screen. Navigation, so it is never part of Undo. */
export interface Place {
  workspace: WorkspaceId;
  panel: PanelId;
  /** The tab Build goes back to. */
  buildPanel: PanelId;
  /** In Brief: the questions and answers are open beside the dashboard. Closed, the dashboard has the whole width. */
  answersOpen: boolean;
  /** The settings page is open, at this section, over whichever workspace it was opened from. */
  settings: SettingsId | null;
  /** Only the charts, with the rail and the workspace line away. In Brief this is Present. */
  focus: boolean;
}

export const startPlace = (): Place => ({ workspace: 'explore', panel: 'dashboard', buildPanel: 'summary', answersOpen: false, settings: null, focus: false });

export function goTo(at: Place, workspace: WorkspaceId): Place {
  return { ...at, workspace, panel: workspace === 'build' ? at.buildPanel : 'dashboard', settings: null, focus: at.focus && workspace !== 'build' };
}

/** Brief has the dashboard too, so opening it from there stays there; every other Panel is a tab of Build. */
export function showPanel(at: Place, panel: PanelId): Place {
  if (panel === 'dashboard') return goTo(at, at.workspace === 'brief' ? 'brief' : 'explore');
  // Privacy is a look aside: Build goes back to the tab it was on.
  return { ...goTo({ ...at, buildPanel: panel === 'privacy' ? at.buildPanel : panel }, 'build'), panel };
}

/** Brief's questions and answers, beside the dashboard or folded away. There are only these two states. */
export const showAnswers = (at: Place, open: boolean): Place => ({ ...goTo(at, 'brief'), answersOpen: open, focus: at.focus && !open });

export const showSettings = (at: Place, settings: SettingsId): Place => ({ ...at, settings, focus: false });

/** What Esc leaves, one step at a time. */
export function stepBack(at: Place): Place {
  if (at.settings) return { ...at, settings: null };
  if (at.focus) return { ...at, focus: false };
  return at.workspace === 'brief' && at.answersOpen ? { ...at, answersOpen: false } : at;
}
