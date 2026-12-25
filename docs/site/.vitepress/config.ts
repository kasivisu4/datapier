// The docs site. It has no pages of its own: every one is made here, from the code, each time the site starts.
// Explanations are @guide comments (src/docs/guide.ts), tool pages come from the catalog (src/docs/pages.ts), and
// versions from CHANGELOG.md. Only the look and the pictures live in this folder.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';
import type { Catalog } from '../../../src/core/catalog';
import { GROUPS } from '../../../src/docs/content';
import { facts } from '../../../src/docs/facts';
import { guidePages, PAGES, readBlocks } from '../../../src/docs/guide';
import { groupsOf, toolPages } from '../../../src/docs/pages';

const repo = fileURLToPath(new URL('../../../', import.meta.url)), site = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(join(repo, path), 'utf8');
const sources = () => ['src', 'mcp'].flatMap((dir) => (readdirSync(join(repo, dir), { recursive: true }) as string[]).filter((f) => /\.(tsx?|mjs)$/.test(f) && !/\.test\./.test(f)).map((f) => `${dir}/${f}`));
const catalog = JSON.parse(read('src/docs/tools.json')) as Catalog;

function pages(): Record<string, string> {
  const files = Object.fromEntries(sources().map((f) => [f, read(f)]));
  return {
    ...guidePages(readBlocks(files), facts(catalog)),
    ...Object.fromEntries(Object.entries(toolPages(catalog)).map(([name, text]) => [`tools/${name}`, text])),
    'versions.md': `---\noutline: 2\n---\n\n${read('CHANGELOG.md').replace('# Changelog', '# Versions')}`,
  };
}
/** Leaves pages that didn't change alone, so that only the others reload. */
function write() {
  for (const [name, text] of Object.entries(pages())) {
    const path = join(site, name);
    if (existsSync(path) && readFileSync(path, 'utf8') === text) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}
const wanted = new Set(Object.keys(pages()));
for (const dir of ['guide', 'tools']) if (existsSync(join(site, dir))) for (const f of readdirSync(join(site, dir))) if (!wanted.has(`${dir}/${f}`)) rmSync(join(site, dir, f));
write();

export default defineConfig({
  base: `${process.env.BASE_PATH ?? '/'}docs/`,
  outDir: '../../dist/docs',
  lang: 'en',
  title: 'DataPier',
  description: 'How to use DataPier: open a file, settle what its numbers mean, shape the charts, and connect Claude.',
  vite: {
    plugins: [{
      name: 'datapier-pages',
      // While writing: a saved comment shows on its page. A fact or a tool needs a restart.
      configureServer(server) {
        server.watcher.add(sources().map((f) => join(repo, f)));
        server.watcher.on('change', (f: string) => { if (/\.(tsx?|mjs)$/.test(f) && !f.startsWith(site)) try { write(); } catch (e) { server.config.logger.error((e as Error).message); } });
      },
    }],
  },
  themeConfig: {
    logo: '/logo.svg',
    // The name as the app writes it (Wordmark in src/ui/People.tsx).
    siteTitle: '<span class="wordmark" role="img" aria-label="DataPier">Data<b>Pier</b></span>',
    search: { provider: 'local' },
    outline: { level: [2, 3], label: 'On this page' },
    nav: [
      { text: 'Guide', link: '/guide/start', activeMatch: '/guide/' },
      { text: 'AI tools', link: '/tools/', activeMatch: '/tools/' },
      { text: `v${catalog.version}`, link: '/versions' },
    ],
    sidebar: [
      ...PAGES.map((g) => ({ text: g.group, items: g.pages.map((p) => ({ text: p.title, link: `/guide/${p.id}` })) })),
      { text: 'Look up', items: [
        { text: 'AI tools', link: '/tools/', collapsed: true, items: groupsOf(catalog).map((g) => ({ text: GROUPS[g].title, link: `/tools/${g}` })) },
        { text: 'Chart specs', link: '/guide/specs' },
        { text: 'Versions', link: '/versions' },
      ] },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/kasivisu4/datapier' }],
  },
});
