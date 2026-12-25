import { describe, expect, it } from 'vitest';
import { AVATAR_COLORS, avatarColor, initials } from './people';

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('Avatars', () => {
  it('takes initials from a name, a user name or an address', () => {
    expect(['Priya Nair', 'Ana de la Cruz', 'someone', 'jo.smith@example.com', 'é', ''].map(initials)).toEqual(['PN', 'AC', 'SO', 'JS', 'É', '?']);
  });
  it('keeps one color for one account', () => {
    expect(avatarColor('a-1')).toBe(avatarColor('a-1'));
    expect(new Set(Array.from({ length: 200 }, (_, i) => avatarColor(`account-${i}`)[0])).size).toBe(AVATAR_COLORS.length);
  });
  it.each(AVATAR_COLORS)('%s with %s can be read', (bg, text) => {
    expect((light(bg) + 0.05) / (light(text) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});
