// How the app looks to one person: light, dark or whatever the computer uses, and the colors of the charts.
// The docs read the same theme: its key and words are VitePress's.
import { create } from 'zustand';

export type Theme = 'auto' | 'light' | 'dark';
export const THEMES: { id: Theme; label: string }[] = [{ id: 'auto', label: 'System' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }];
/** index.html reads it too, before anything is drawn. */
export const THEME_KEY = 'vitepress-theme-appearance';

/** @guide start 45 Light and dark
 * DataPier follows your computer. To choose for yourself, click [[Theme]] at the bottom left: {{themes}}. These docs use the same setting.
 */

const read = (): Theme => { const t = typeof localStorage === 'undefined' ? null : localStorage.getItem(THEME_KEY); return t === 'light' || t === 'dark' ? t : 'auto'; };
export const useTheme = create<{ theme: Theme }>(() => ({ theme: read() }));

const show = (theme: Theme) => {
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  useTheme.setState({ theme });
};
export function setTheme(theme: Theme) {
  localStorage.setItem(THEME_KEY, theme);
  show(theme);
}

/** @guide start 46 Chart colors
 * [[Palette]], in [[Settings]] under [[Appearance]], colors every chart you haven't given a color of its own: {{palettes}}. This browser remembers it. You can also ask: "use the Editorial palette".
 */
export const PALETTES = [
  { id: 'minimal', label: 'Minimal', about: 'Calm grays, with indigo for lines and what you select' },
  { id: 'vibrant', label: 'Vibrant', about: 'Bright and saturated' },
  { id: 'distinct', label: 'Distinct', about: 'Colors far apart, for charts with many groups' },
  { id: 'editorial', label: 'Editorial', about: 'Warm, like a printed report' },
] as const;
export type PaletteId = (typeof PALETTES)[number]['id'];
/** index.html reads it too, before anything is drawn. */
export const PALETTE_KEY = 'datapier.palette';

const readPalette = (): PaletteId => { const kept = typeof localStorage === 'undefined' ? null : localStorage.getItem(PALETTE_KEY); return PALETTES.find((p) => p.id === kept)?.id ?? 'minimal'; };
export const usePalette = create<{ palette: PaletteId }>(() => ({ palette: readPalette() }));
/** Nothing is drawn again: the colors are CSS (index.css), and charts name theirs through it. */
const showPalette = (palette: PaletteId) => {
  document.documentElement.dataset.palette = palette;
  usePalette.setState({ palette });
};
export function setPalette(palette: PaletteId) {
  localStorage.setItem(PALETTE_KEY, palette);
  showPalette(palette);
}

// Changed in another tab, or the theme in the docs.
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('storage', (e) => { if (e.key === THEME_KEY) show(read()); if (e.key === PALETTE_KEY) showPalette(readPalette()); });
