// Makes the guide from the code. An explanation is a comment beside what it explains:
//
//   /** @guide charts 20 Kinds of chart
//    * Pick one above the chart: {{kinds}}
//    */
//
// `charts` is the page, 20 its place on it, and the rest the heading; 0 without a heading is the page's opening.
// Inside, {{name}} is a fact from facts.ts, [[Add chart]] is words on screen (guide.test.ts checks they are still
// there), and a link names a page: [the Brief](brief#checks), [tools](tools/chart). Pure: text in, text out.

/** The pages, in the order of the sidebar. What is on them is in the code. */
export const PAGES: { group: string; pages: { id: string; title: string }[] }[] = [
  { group: 'Start', pages: [{ id: 'start', title: 'Your first dashboard' }, { id: 'data', title: 'Open your data' }, { id: 'workspace', title: 'Your workspace' }] },
  { group: 'Build a dashboard', pages: [{ id: 'charts', title: 'Change a chart' }, { id: 'arrange', title: 'Arrange charts' }, { id: 'filters', title: 'Filter and zoom' }, { id: 'sql', title: 'Use SQL' }, { id: 'share', title: 'Share it' }, { id: 'products', title: 'Data Products' }] },
  { group: 'Trust the numbers', pages: [{ id: 'brief', title: 'What the numbers mean' }, { id: 'checks', title: 'Checks' }, { id: 'privacy', title: 'Where your data goes' }] },
  { group: 'Work with AI', pages: [{ id: 'prompts', title: 'Ask in words' }, { id: 'models', title: 'Connect a model' }, { id: 'agents', title: 'Connect Claude' }, { id: 'agent-access', title: 'What agents may do' }] },
];
/** Pages that aren't in the sidebar's groups above. `home` is the front page. */
const OTHER = ['home', 'specs'];
export const PAGE_IDS = [...PAGES.flatMap((g) => g.pages.map((p) => p.id)), ...OTHER];
const titleOf = (id: string) => PAGES.flatMap((g) => g.pages).find((p) => p.id === id)?.title ?? 'Chart specs';

export interface Block { page: string; at: number; title: string; body: string; file: string }

/** Every @guide comment in these files. */
export function readBlocks(files: Record<string, string>): Block[] {
  return Object.entries(files).flatMap(([file, text]) => [...text.matchAll(/^[ \t]*\/\*\* @guide (\S+) (\d+)(?: (.+))?\n([\s\S]*?)\*\//gm)].map(([, page, at, title = '', body]) => {
    if (!PAGE_IDS.includes(page)) throw new Error(`${file}: @guide names the page "${page}", which is not in src/docs/guide.ts.`);
    return { page, at: Number(at), title: title.trim(), body: body.split('\n').map((l) => l.replace(/^[ \t]*\* ?/, '')).join('\n').trim(), file };
  })).sort((a, b) => a.at - b.at);
}

const LABEL = /\[\[([^\]]+)\]\]/g;
/** The words on screen these blocks name, for checking them against the app. */
export const labelsIn = (blocks: Block[]) => blocks.flatMap((b) => [...`${b.title}\n${b.body}`.matchAll(LABEL)].map((m) => ({ label: m[1], file: b.file })));

function filled(b: Block, facts: Record<string, string>): string {
  return b.body
    .replace(/\{\{(\w+)\}\}/g, (_, name: string) => { if (!(name in facts)) throw new Error(`${b.file}: there is no fact "${name}" in src/docs/facts.ts.`); return facts[name]; })
    .replace(LABEL, '<span class="ui">$1</span>')
    .replace(/\]\((?!https?:|\/|#)([\w-]+)(\/[\w-]*)?(#[\w-]+)?\)/g, (_, page: string, sub = '', hash = '') => {
      if (page === 'tools') return `](/tools${sub || '/'}${hash})`;
      if (page === 'versions') return '](/versions)';
      if (!PAGE_IDS.includes(page)) throw new Error(`${b.file}: a link leads to the page "${page}", which doesn't exist.`);
      return `](/guide/${page}${hash})`;
    });
}

/** Where a page's words come from, so that a reader can correct them there. */
const sources = (blocks: Block[], repo: string) => `<p class="sources">Made from ${[...new Set(blocks.map((b) => b.file))].map((f) => `<a href="${repo}/blob/main/${f}">${f}</a>`).join(', ')}</p>`;

/** File name → Markdown: a page for each subject, and the front page. */
export function guidePages(blocks: Block[], facts: Record<string, string>): Record<string, string> {
  const on = (id: string) => blocks.filter((b) => b.page === id);
  const pages = Object.fromEntries(PAGE_IDS.filter((id) => id !== 'home').map((id) => {
    const mine = on(id);
    if (!mine.length) throw new Error(`No @guide comment writes the page "${id}".`);
    return [`guide/${id}.md`, [`# ${titleOf(id)}`, ...mine.map((b) => `${b.title ? `## ${b.title}\n\n` : ''}${filled(b, facts)}`), sources(mine, facts.repo)].join('\n\n')];
  }));
  const [opening, ...steps] = on('home');
  pages['index.md'] = [
    '---\nlayout: page\nsidebar: false\naside: false\ntitle: DataPier docs\ntitleTemplate: false\n---',
    '<div class="home vp-doc">',
    `<header>\n\n# ${opening.title}\n\n${filled(opening, facts)}\n\n</header>`,
    ...steps.map((b, i) => `<section class="step">\n<div class="words"><span class="count">${i + 1}</span>\n\n## ${b.title}\n\n${filled(b, facts).replace(/\n*!\[[^\]]*\]\([^)]*\)/, '')}\n\n</div>\n\n${/!\[[^\]]*\]\([^)]*\)/.exec(b.body)?.[0] ?? ''}\n\n</section>`),
    '</div>',
  ].join('\n\n');
  return pages;
}
