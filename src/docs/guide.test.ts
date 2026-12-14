// Keeps the docs true to the app: every page has its words, every name in them is still on screen, every link leads somewhere.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Catalog } from '../core/catalog';
import { matchRules, RULE_EXAMPLES } from '../core/promptRules';
import { facts } from './facts';
import { guidePages, labelsIn, PAGE_IDS, readBlocks } from './guide';
import { toolPages } from './pages';
import tools from './tools.json';

const catalog = tools as unknown as Catalog;
const files = Object.fromEntries(['src', 'mcp'].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).map((f) => `${d}/${f}`)).filter((f) => /\.(tsx?|mjs)$/.test(f) && !/\.test\./.test(f) && !f.startsWith('src/docs/')).map((f) => [f, readFileSync(f, 'utf8')]));
const blocks = readBlocks(files);
const known = facts(catalog);
const pages: Record<string, string> = { ...guidePages(blocks, known), ...Object.fromEntries(Object.entries(toolPages(catalog)).map(([n, t]) => [`tools/${n}`, t])), 'versions.md': '' };

describe('The guide', () => {
  it('names only buttons and tabs the app has', () => {
    const code = Object.entries(files).filter(([f]) => /^src\/(ui|core|domain)\//.test(f)).map(([, t]) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')).join('\n');
    // "Use sample lending data" is put together from the sample's own name.
    const onScreen = (label: string) => code.includes(label) || (label.startsWith('Use ') && code.toLowerCase().includes(`label: '${label.slice(4)}'`));
    expect(labelsIn(blocks).filter(({ label }) => !onScreen(label))).toEqual([]);
  });
  it('has no two sections in one place, and uses every fact', () => {
    const places = blocks.map((b) => `${b.page} ${b.at}`);
    expect(places.filter((p, i) => places.indexOf(p) !== i)).toEqual([]);
    expect(Object.keys(known).filter((k) => !blocks.some((b) => b.body.includes(`{{${k}}}`)))).toEqual([]);
    expect(Object.entries(known).filter(([, v]) => !v || /undefined|NaN/.test(v))).toEqual([]);
  });
  it('links only to pages and headings that exist', () => {
    const slug = (h: string) => h.replace(/ \{#.*\}$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/^(\d)/, '_$1');
    const lost = Object.entries(pages).flatMap(([name, text]) => [...text.matchAll(/\]\((\/[^)#]*)(?:#([^)]+))?\)/g)].filter(([, to, at]) => {
      if (to.endsWith('.webp')) return !readdirSync('docs/site/public').includes(to.slice(1));
      const page = pages[to === '/versions' ? 'versions.md' : `${to.slice(1)}${to.endsWith('/') ? 'index' : ''}.md`];
      return page === undefined || (at !== undefined && !page.includes(`{#${at}}`) && ![...page.matchAll(/^## (.+)$/gm)].some((h) => slug(h[1]) === at));
    }).map((m) => `${name}: ${m[0]}`));
    expect(lost).toEqual([]);
  });
  it('has every page, and no leftover marks', () => {
    for (const id of PAGE_IDS.filter((x) => x !== 'home')) expect(pages[`guide/${id}.md`]).toMatch(/^# .+/);
    for (const [name, text] of Object.entries(pages)) expect(text.match(/\{\{|\[\[|@guide/), name).toBeNull();
  });
  it('tells an author what is wrong', () => {
    const one = (body: string, page = 'data') => readBlocks({ 'a.ts': `/** @guide ${page} 0\n * ${body}\n */` });
    expect(() => one('x', 'nowhere')).toThrow('a.ts: @guide names the page "nowhere"');
    const rest = blocks.filter((b) => b.page !== 'data');
    expect(() => guidePages([...rest, ...one('{{wrong}}')], known)).toThrow('a.ts: there is no fact "wrong"');
    expect(() => guidePages([...rest, ...one('[x](wrong)')], known)).toThrow('a.ts: a link leads to the page "wrong"');
    expect(() => guidePages(rest, known)).toThrow('No @guide comment writes the page "data"');
  });
});

describe('The phrases the guide says work without a model', () => {
  const tile = { id: 't', title: 'A chart', hidden: false, options: ['scale', 'topN', 'sort', 'labels', 'chart', 'dots', 'relative', 'highlight'] as const };
  it.each(RULE_EXAMPLES.map((x) => x.say))('%s', (say) => expect(matchRules(say, [{ ...tile, options: [...tile.options] }], 't')?.kind).toBe('calls'));
});
