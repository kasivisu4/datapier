import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');
const TAGLINE = 'Where data teams and decision-makers meet';
const shapes = (path: string) => [...read(path).matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);

it('the page is described by DataPier’s one line, and shows the mark in its tab', () => {
  const page = read('index.html');
  expect(read('src/ui/People.tsx')).toContain(`TAGLINE = '${TAGLINE}'`);
  expect(page).toContain(`<meta name="description" content="${TAGLINE}" />`);
  expect(page).toContain('href="/favicon.svg"');
  expect(page).toContain('<title>DataPier</title>');
});

it('the favicon and the docs logo are the same mark as the app’s', () => {
  const mark = shapes('src/ui/People.tsx');
  expect(mark).toHaveLength(2);
  expect(shapes('public/favicon.svg')).toEqual(mark);
  expect(shapes('docs/site/public/logo.svg')).toEqual(mark);
});

it('the open menu has the name alone, and the mark stands for it once folded', () => {
  const shell = read('src/ui/Shell.tsx');
  expect(shell).toMatch(/\{wide \? <span [^>]*><Wordmark \/><\/span> : <Mark size=\{22\} label="DataPier" \/>\}/);
  expect(shell.match(/<Mark\b/g)).toHaveLength(1);
});

it('both halves of the name have one weight, and only the color differs', () => {
  expect(read('src/ui/People.tsx')).toContain('className="font-semibold tracking-[-0.03em] text-brand-ink">Data<span className="text-brand">Pier</span>');
});

it('the menu has a short line under the name, and the whole one is in one place: the headline of the start page', () => {
  expect(read('src/ui/Shell.tsx')).toMatch(/\{wide && <p className="[^"]*whitespace-nowrap[^"]*">Data to decisions<\/p>\}/);
  const shown = readdirSync('src/ui').filter((f) => f.endsWith('.tsx') && /\{TAGLINE\}|>Where data teams/.test(read(`src/ui/${f}`)));
  expect(shown).toEqual(['Start.tsx']);
  expect(read('src/ui/Start.tsx').match(/<h1 [^>]*>\{TAGLINE\}<\/h1>/g)).toHaveLength(1);
});
