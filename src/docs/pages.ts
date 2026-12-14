// The tool reference as Markdown pages, one for each group, made from the catalog. Pure.
import type { Catalog, CatalogTool } from '../core/catalog';
import { GROUPS } from './content';
import { argsOf } from './schemaText';

export const EFFECT = {
  read: { label: 'Only reads', badge: 'tip', about: 'changes nothing' },
  view: { label: 'Changes the view', badge: 'info', about: 'how things look or are arranged, and which rows are shown' },
  meaning: { label: 'Changes meaning', badge: 'warning', about: 'what a number stands for. In Hybrid, the usual mode, it waits for your approval' },
  data: { label: 'Opens a file', badge: 'warning', about: 'replaces what is open. If a dashboard is open, it waits for you in every mode' },
} as const;

/** Catalog text is plain text: nothing in it may turn into a tag, a Vue expression, emphasis or a table cell. */
const plain = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/[{}*_|[\]]/g, (c) => `&#${c.charCodeAt(0)};`);
const badge = (t: CatalogTool) => `<Badge type="${EFFECT[t.effect].badge}" text="${EFFECT[t.effect].label}" />${t.who === 'agent' ? ' <Badge type="info" text="MCP only" />' : ''}`;
/** Text from here may hold `code`, which must stay code. */
const cell = (s: string) => s.split(/(`[^`]+`)/).map((x) => (x.startsWith('`') ? x : plain(x))).join('');
const anchor = (t: CatalogTool) => t.id.replace('.', '-').toLowerCase();

/** A card: what it does, then how people ask for it, then the arguments folded away. */
function toolSection(t: CatalogTool): string {
  const args = argsOf(t.args);
  return [
    '<div class="tool">',
    `## ${t.id} {#${anchor(t)}}`,
    `<p class="tags">${badge(t)} <span>MCP name <code>${t.id.replace('.', '_')}</code></span></p>`,
    plain(t.summary),
    ...t.examples.map((e) => `<details class="example">\n<summary>${plain(e.prompt)}</summary>\n\n\`\`\`json\n${JSON.stringify(e.args, null, 2)}\n\`\`\`\n\n</details>`),
    args.length
      ? `<details class="arguments">\n<summary>${args.filter((a) => !/[.[]/.test(a.path)).map((a) => `<code>${a.path}</code>`).join(' ')}</summary>\n\n${['| Argument | Takes | Notes |', '| --- | --- | --- |', ...args.map((a) => `| \`${a.path}\`${a.required ? '' : ' <span class="optional">optional</span>'} | ${cell(a.type)} | ${cell(a.about)} |`)].join('\n')}\n\n</details>`
      : '<p class="none">Takes no arguments.</p>',
    '</div>',
  ].join('\n\n');
}

/** The groups an AI has Tools in, in order. */
export const groupsOf = ({ tools }: Catalog) => Object.keys(GROUPS).filter((g) => tools.some((t) => t.group === g && t.who !== 'person'));

/** File name → Markdown. */
export function toolPages(catalog: Catalog): Record<string, string> {
  const forAI = catalog.tools.filter((t) => t.who !== 'person'), forPeople = catalog.tools.filter((t) => t.who === 'person');
  const pages = Object.fromEntries(groupsOf(catalog).map((g) => [`${g}.md`, [
    '---\noutline: 2\n---',
    `# ${GROUPS[g].title}`,
    GROUPS[g].about,
    ...forAI.filter((t) => t.group === g).map(toolSection),
  ].join('\n\n')]));
  pages['index.md'] = [
    '# AI tools',
    `Everything an AI can do in DataPier is one of these ${forAI.length} tools. The [built-in model](/guide/prompts) and [MCP agents](/guide/agents) use the same ones, with the same checks, and you can undo any change they make to the dashboard. Opening another file can’t be undone, so you are asked first.`,
    '## What a tool can change',
    Object.values(EFFECT).map((e) => `- <Badge type="${e.badge}" text="${e.label}" /> ${e.about}.`).join('\n'),
    ...groupsOf(catalog).map((g) => [
      `## ${GROUPS[g].title}`,
      `| Tool | What it does |\n| --- | --- |\n${forAI.filter((t) => t.group === g).map((t) => `| [\`${t.id}\`](./${g}#${anchor(t)}) | ${plain(firstSentence(t.summary))} |`).join('\n')}`,
    ].join('\n\n')),
    '## Only you can',
    'No AI is offered these, and one that asks is refused.',
    `| Tool | What it does |\n| --- | --- |\n${forPeople.map((t) => `| \`${t.id}\` | ${plain(firstSentence(t.summary))} |`).join('\n')}`,
    'Opening a file from your computer, sharing, and the model, privacy and MCP settings aren’t tools at all.',
  ].join('\n\n');
  return pages;
}

const firstSentence = (s: string) => { const t = s.replace(/^Start here\. /, ''); return /^.*?\.(?=\s+[A-Z])/.exec(t)?.[0] ?? t; };
