// Every data color a spec can name has a step for each theme, and no screen paints a color that only suits one.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PALETTES } from '../app/theme';
import { HUES, LINE, PRIMARY, SERIES } from '../core/chartSpec';

const css = readFileSync('src/index.css', 'utf8');
it.each(Object.entries(HUES))('%s is drawn as its step for the theme', (name, hex) => {
  expect(css).toMatch(new RegExp(`--hue-${name}: light-dark\\(${hex}, #[0-9a-f]{6}\\)`));
  for (const paint of ['fill', 'stroke', 'stop-color']) expect(css).toContain(`.mosaic-chart [${paint}="${hex}"] { ${paint}: var(--hue-${name}); }`);
});
it('what a chart is drawn in without a color of its own shows in the palette', () => {
  const names = { [PRIMARY]: 'primary', [LINE]: 'line', ...Object.fromEntries(SERIES.map((hex, i) => [hex, i + 1])) };
  // Each stands for one thing, or a palette could not tell a bar from a group.
  expect(new Set([...Object.keys(names), ...Object.values(HUES)]).size).toBe(2 + SERIES.length + Object.keys(HUES).length);
  for (const [hex, name] of Object.entries(names)) for (const paint of ['fill', 'stroke', 'stop-color']) expect(css).toContain(`.mosaic-chart [${paint}="${hex}"] { ${paint}: var(--chart-${name}); }`);
});
it('every plain color in the charts follows the theme', () => {
  for (const hex of new Set(readFileSync('src/spec/buildSpec.ts', 'utf8').match(/#[0-9a-f]{6}\b/g))) expect(css).toContain(`[stroke="${hex}"]`);
});
/** A named color's two values, light then dark. */
const pair = (name: string) => {
  const found = css.match(new RegExp(`--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`));
  if (!found) throw new Error(`--${name} has no light and dark value`);
  return [found[1], found[2]];
};
/** WCAG contrast between two colors, from 1 to 21. */
const contrast = (a: string, b: string) => {
  const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const everywhere = ['surface', 'panel', 'faint', 'wash'];
const readable: [text: string, on: string[], least: number][] = [
  ['ink', everywhere, 4.5], ['ink-2', everywhere, 4.5], ['muted', everywhere, 4.5], ['on-ink', ['ink'], 4.5],
  ['good', ['surface', 'panel', 'good-soft'], 4.5], ['warn', ['surface', 'panel', 'warn-soft'], 4.5], ['bad', ['surface', 'panel', 'bad-soft'], 4.5], ['up', everywhere, 4.5], ['down', everywhere, 4.5],
  ['select', everywhere, 3],
];
it.each(readable)('%s can be read in both themes', (text, on, least) => {
  for (const back of on) for (const theme of [0, 1]) expect(contrast(pair(`color-${text}`)[theme], pair(`color-${back}`)[theme]), `${text} on ${back}, ${['light', 'dark'][theme]}`).toBeGreaterThanOrEqual(least);
});
it('data colors stand out from their card, except the three known to be too pale in light', () => {
  const pale = (theme: 0 | 1) => Object.keys(HUES).filter((name) => contrast(pair(`hue-${name}`)[theme], pair('color-panel')[theme]) < 3).sort();
  expect(pale(0)).toEqual(['pink', 'teal', 'yellow']);
  expect(pale(1)).toEqual([]);
});

/** An oklch color as the hex a screen shows. */
const hexOf = (color: string) => {
  if (color.startsWith('#')) return color;
  const [L, C, H] = color.match(/[\d.]+/g)!.map(Number), a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3);
  return `#${[4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((c) => Math.min(1, Math.max(0, c))).map((c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)).map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
};
/** A palette's colors by name, for one theme. */
const paletteOf = (id: string, theme: 0 | 1) => {
  const block = css.match(new RegExp(`\\[data-palette="${id}"\\] \\{([^}]*)\\}`))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/--chart-([\w-]+): light-dark\((#[0-9a-f]{6}|oklch\([^)]*\)), (#[0-9a-f]{6}|oklch\([^)]*\))\)/g)].map((m) => [m[1], hexOf(m[2 + theme])]));
};
const ROLES = ['1', '2', '3', '4', '5', '6', '7', '8', 'line', 'muted', 'primary', 'selected'];
/** Agreed as they are, though paler than 3:1 on their card: groups always come with a legend and a tooltip. Add none by accident. */
const PALE: Record<string, [light: string[], dark: string[]]> = {
  minimal: [[], []], vibrant: [['4'], ['1', 'line', 'primary']], distinct: [['2', '3', '4', 'selected'], []], editorial: [['4'], []],
};
it.each(PALETTES.map((p) => p.id))('the %s palette has every color, and only the known ones are too pale', (id) => {
  for (const theme of [0, 1] as const) {
    const colors = paletteOf(id, theme), card = pair('color-panel')[theme];
    expect(Object.keys(colors).sort()).toEqual(ROLES);
    expect(new Set(SERIES.map((_, i) => colors[i + 1])).size).toBe(SERIES.length);
    // Muted is what steps back, so it is meant to be pale, but never as strong as what stays.
    expect(ROLES.filter((r) => r !== 'muted' && contrast(colors[r], card) < 3)).toEqual(PALE[id][theme]);
    for (const strong of ['primary', 'selected']) expect(contrast(colors.muted, card)).toBeLessThan(contrast(colors[strong], card));
  }
});
it('screens use named colors', () => {
  const plain = readdirSync('src/ui').filter((f) => f.endsWith('.tsx')).flatMap((f) => [...readFileSync(`src/ui/${f}`, 'utf8').matchAll(/#[0-9a-fA-F]{6}\b|(?:bg|text|border)-(?:white|black)(?!\/)/g)].map((m) => `${f}: ${m[0]}`));
  expect(plain).toEqual([]);
});
