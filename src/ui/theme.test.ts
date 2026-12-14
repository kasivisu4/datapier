// Every data color a spec can name has a step for each theme, and no screen paints a color that only suits one.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { HUES } from '../core/chartSpec';

const css = readFileSync('src/index.css', 'utf8');
it.each(Object.entries(HUES))('%s is drawn as its step for the theme', (name, hex) => {
  expect(css).toMatch(new RegExp(`--hue-${name}: light-dark\\(${hex}, #[0-9a-f]{6}\\)`));
  for (const paint of ['fill', 'stroke', 'stop-color']) expect(css).toContain(`.mosaic-chart [${paint}="${hex}"] { ${paint}: var(--hue-${name}); }`);
});
it('every plain color in the charts follows the theme', () => {
  for (const hex of new Set(readFileSync('src/spec/buildSpec.ts', 'utf8').match(/#[0-9a-f]{6}\b/g))) expect(css).toContain(`[stroke="${hex}"]`);
});
it('screens use named colors', () => {
  const plain = readdirSync('src/ui').filter((f) => f.endsWith('.tsx')).flatMap((f) => [...readFileSync(`src/ui/${f}`, 'utf8').matchAll(/#[0-9a-fA-F]{6}\b|(?:bg|text|border)-(?:white|black)(?!\/)/g)].map((m) => `${f}: ${m[0]}`));
  expect(plain).toEqual([]);
});
