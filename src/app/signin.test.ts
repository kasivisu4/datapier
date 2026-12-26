import { afterEach, describe, expect, it, vi } from 'vitest';

async function at(search: string) {
  vi.stubGlobal('location', { search, hash: '', href: `http://localhost/${search}`, origin: 'http://localhost', pathname: '/' });
  return (await import('./cloud')).isSignInReturn();
}

describe('coming back from signing in', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is known by the address the app asked for', async () => expect(await at('?signin=return&code=abc')).toBe(true));

  // Supabase leaves out what follows the ? when only the plain address is allowed. The sign-in screen came up again, saying nothing.
  it('is known by the code, or by what went wrong, without it', async () => {
    expect(await at('?code=abc')).toBe(true);
    expect(await at('?error=access_denied&error_description=Cancelled')).toBe(true);
  });

  it('is nothing else', async () => expect([await at(''), await at('?q=1')]).toEqual([false, false]));
});
