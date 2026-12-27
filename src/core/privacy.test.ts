import { describe, expect, it } from 'vitest';
import { loopbackHint } from './privacy';

const site = 'https://kasivisu4.github.io', local = 'http://localhost:1234/v1';

describe('A model server on this computer that a website can\'t reach', () => {
  it.each(['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed', 'signal timed out', 'The operation was aborted due to timeout'])('says where to allow it after "%s"', (error) => {
    const hint = loopbackHint(error, site, local);
    for (const words of ['Local network', 'Apps on device', 'address bar', 'managed by a company']) expect(hint).toContain(words);
  });
  it.each(['http://127.0.0.1:11434/v1', 'http://[::1]:8080/v1'])('also for %s', (server) => expect(loopbackHint('Failed to fetch', site, server)).not.toBeNull());
  it.each([
    ['the page is on this computer too', 'Failed to fetch', 'http://localhost:5173', local],
    ['the server is somewhere else', 'Failed to fetch', site, 'https://api.openai.com/v1'],
    ['its name only looks like this computer', 'Failed to fetch', site, 'https://localhost.example.com/v1'],
    ['the server answered', 'The server answered 401.', site, local],
    ['the address is not one', 'Failed to fetch', site, 'localhost'],
  ])('says nothing when %s', (_, error, page, server) => expect(loopbackHint(error, page, server)).toBeNull());
});
