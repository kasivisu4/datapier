// Light, dark, or whatever the computer uses. The docs read the same setting: the key and its words are VitePress's.
import { create } from 'zustand';

export type Theme = 'auto' | 'light' | 'dark';
export const THEMES: { id: Theme; label: string }[] = [{ id: 'auto', label: 'System' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }];
/** index.html reads it too, before anything is drawn. */
export const THEME_KEY = 'vitepress-theme-appearance';

/** @guide start 45 Light and dark
 * DataPier follows your computer. To choose for yourself, open the menu at the top right and set [[Theme]]: {{themes}}. These docs use the same setting.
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
// Changed in another tab, or in the docs.
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('storage', (e) => { if (e.key === THEME_KEY) show(read()); });
