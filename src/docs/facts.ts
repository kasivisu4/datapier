// What the guide states that the app already knows, read from the app's own lists, so a page can't say otherwise.
// The text in the code asks for these by name: {{kinds}}.
import pkg from '../../package.json';
import { emptyBrief, reduceBrief } from '../core/brief';
import { PALETTES, THEMES } from '../app/theme';
import type { Catalog } from '../core/catalog';
import { CHART_KINDS, EDITOR_TABS } from '../core/chartEdit';
import { FILTER_CONTROLS } from '../core/filterControls';
import { KPI_DETAILS } from '../core/kpis';
import { ACCEPTED_FILES, MAX_FILE, MAX_TABLE } from '../core/dataFormat';
import { LINK_SERVICES } from '../core/dataLink';
import { BUILD_PANELS, SETTINGS, WORKSPACES } from '../core/workspaces';
import { RULE_EXAMPLES } from '../core/promptRules';
import { MODES } from '../core/questions';
import { MAX_SOURCES } from '../core/pipeline';
import { MAX_LINKS, MAX_MB } from '../core/share';
import type { DatasetProfile } from '../core/types';
import { packById } from '../domain';
import { argsOf } from './schemaText';

const GB = 1024 ** 3;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/</g, '&lt;');
const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');
const bold = (s: string) => `**${s}**`;
const several = (words: string[]) => `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** The sample's columns, as a fresh load finds them. Only what drafting the Brief looks at. */
const column = (name: string, type: string, max?: string) => ({ name, type, nullPct: 0, distinct: 5, top: [], max });
const SAMPLE = { table: 'raw', fileName: 'loans.csv', rows: 0, fingerprint: '', columns: [column('loan_id', 'VARCHAR'), column('issue_date', 'DATE', '2025-10-12'), column('first_payment_date', 'DATE'), column('loan_amount', 'DOUBLE'), column('loan_status', 'VARCHAR'), column('days_past_due', 'BIGINT'), column('grade', 'VARCHAR'), column('addr_state', 'VARCHAR'), column('int_rate', 'DOUBLE')] } as unknown as DatasetProfile;

export function facts(catalog: Catalog): Record<string, string> {
  const pack = packById('lending'), brief = reduceBrief(emptyBrief(), { type: 'draft', fields: pack.draftFields(SAMPLE) });
  const spec = argsOf(catalog.tools.find((t) => t.id === 'chart.create')!.args).filter((a) => a.path.startsWith('spec.')).map((a) => [`\`${a.path.slice(5)}\``, cell(a.type), cell(a.about.replace(/spec\./g, ''))]);
  return {
    site: pkg.homepage, repo: pkg.repository, node: pkg.engines.node.replace(/\D+/g, ''),
    tools: String(catalog.tools.filter((t) => t.who !== 'person').length),
    files: several(ACCEPTED_FILES.split(',').map((x) => `\`${x}\``)),
    maxFile: `${MAX_FILE / GB} GB`, maxTable: `${MAX_TABLE / GB} GB`, maxSources: String(MAX_SOURCES), shareMb: `${MAX_MB} MB`, shareLinks: String(MAX_LINKS),
    links: table(['From', 'How'], LINK_SERVICES.map((s) => [s.name, `${s.howTo.replace(/(?:hf|s3|gs):\/\//g, '`$&`')}<br>\`${s.example}\``])),
    kinds: table(['Kind', 'Good for'], CHART_KINDS.map((k) => [bold(k.label), k.goodFor])),
    editorTabs: table(['Tab', 'What you change there'], EDITOR_TABS.map((t) => [bold(t.label), t.about])),
    kpiDetails: table(['Choice', 'What it shows'], KPI_DETAILS.map((d) => [bold(d.label), d.about])),
    filterControls: table(['Filter', 'For'], FILTER_CONTROLS.map((c) => [bold(c.label), c.about])),
    panels: table(['Tab', 'What it shows'], BUILD_PANELS.map((p) => [bold(p.label), p.about])),
    workspaces: table(['Workspace', 'What it is for'], WORKSPACES.map((w) => [bold(w.label), w.about])),
    settings: table(['Section', 'What is in it'], SETTINGS.map((x) => [bold(x.label), x.about])),
    themes: several(THEMES.map((t) => bold(t.label))),
    palettes: several(PALETTES.map((p) => bold(p.label))),
    modes: table(['Mode', 'Questions it asks', 'Changes an AI makes'], MODES.map((m) => [bold(m.label), m.asks, m.title])),
    phrases: table(['Type', 'What it does'], RULE_EXAMPLES.map((x) => [`\`${x.say}\``, x.does])),
    definitions: table(['Definition', 'Choices'], brief.order.map((id) => brief.fields[id]).filter((f) => f.kind !== 'role' && f.options.length > 1).map((f) => [f.label, f.options.map((o) => cell(o.label)).join('<br>')])),
    checks: table(['Check on the sample'], pack.checks(brief).map((c) => [c.label])),
    chartSpec: table(['Key', 'Takes', 'Notes'], spec),
  };
}
