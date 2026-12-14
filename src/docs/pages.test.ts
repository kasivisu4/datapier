import { describe, expect, it } from 'vitest';
import type { Catalog } from '../core/catalog';
import { groupsOf, toolPages } from './pages';
import { argsOf } from './schemaText';
import tools from './tools.json';

const catalog = tools as unknown as Catalog;
const pages = toolPages(catalog);

describe('The tool reference', () => {
  it('has a section for every Tool an AI can use, and lists each one', () => {
    for (const t of catalog.tools.filter((x) => x.who !== 'person')) {
      const anchor = `{#${t.id.replace('.', '-').toLowerCase()}}`;
      expect(pages[`${t.group}.md`]).toContain(`## ${t.id} ${anchor}`);
      expect(pages['index.md']).toContain(`[\`${t.id}\`](./${t.group}#${anchor.slice(2, -1)})`);
    }
    expect(Object.keys(pages).sort()).toEqual([...groupsOf(catalog).map((g) => `${g}.md`), 'index.md'].sort());
  });
  it('lists what only a person may do, without a section that suggests an AI can', () => {
    for (const t of catalog.tools.filter((x) => x.who === 'person')) {
      expect(pages['index.md']).toContain(`| \`${t.id}\` |`);
      expect(Object.values(pages).join('\n')).not.toContain(`## ${t.id}`);
    }
  });
  it('keeps the catalog\'s words from turning into tags, Vue or table cells', () => {
    const odd = { version: '1', tools: [{ id: 'chart.odd', group: 'chart', summary: 'Use <b> or {{ x }} | y', effect: 'view', who: 'model', examples: [], args: { type: 'object', properties: { a: { type: 'string', enum: ['x', 'y'] } } } }] } as unknown as Catalog;
    const page = toolPages(odd)['chart.md'];
    expect(page).not.toMatch(/<b>|\{\{/);
    expect(page).toContain('x &#124; y');
  });
});

describe('Arguments', () => {
  const channel = { type: 'object', properties: { field: { type: 'string' } }, required: ['field'] };
  it('are named by their path, also inside lists', () => {
    const schema = { type: 'object', required: ['rows'], properties: { rows: { type: 'array', items: channel } } };
    expect(argsOf(schema as never).map((a) => [a.path, a.required])).toEqual([['rows', true], ['rows[].field', true]]);
  });
  it('shaped the same are described once', () => {
    const schema = { type: 'object', properties: { x: channel, y: channel } };
    expect(argsOf(schema as never).map((a) => [a.path, a.about])).toEqual([['x', ''], ['x.field', ''], ['y', 'Takes the same as `x`.']]);
  });
});
