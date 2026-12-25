// Who someone is on screen: their initials, on a color that stays theirs. Pure.

/** Background and text of each pair, from docs/style-guidelines.md. Green, amber and red mean something else, so they are not here. */
export const AVATAR_COLORS: readonly [background: string, text: string][] = [
  ['#EDE9FE', '#5B21B6'], ['#FCE7F3', '#9D174D'], ['#FAE8FF', '#86198F'], ['#E0E7FF', '#3730A3'],
  ['#E7E5E4', '#44403C'], ['#F3E3DA', '#7C3A1D'], ['#CFFAFE', '#155E75'], ['#ECEBD3', '#4D4A16'],
];

/** The color goes by the account, not the name, so it stays when the name changes. */
export function avatarColor(accountId: string): readonly [string, string] {
  let h = 2166136261;
  for (const c of accountId) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return AVATAR_COLORS[(h >>> 0) % AVATAR_COLORS.length];
}

/** "Priya Nair" → "PN", "kasivisu4" → "KA". */
export function initials(name: string): string {
  const words = name.replace(/@.*$/, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words.at(-1)!].map((w) => [...w][0]) : [...(words[0] ?? '?')].slice(0, 2);
  return letters.join('').toUpperCase();
}
