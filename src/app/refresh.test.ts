import { describe, expect, it, vi } from 'vitest';
import { toolsFor } from '../tools';
import { sourceOfVersion } from './refresh';

// The page the app would be on.
vi.hoisted(() => Object.assign(globalThis, { location: new URL('http://localhost/'), document: { addEventListener: () => {} }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }));

const version = (from: string | undefined, origin?: { address?: string; query?: string }) =>
  ({ metadata: { datasets: [{ pulled: from ? { from, at: '2027-01-01T00:00:00Z' } : undefined }] }, origin }) as unknown as Parameters<typeof sourceOfVersion>[0];

describe('sourceOfVersion', () => {
  it('reads a ClickHouse query or a link again', () => {
    expect(sourceOfVersion(version('clickhouse', { address: 'https://ch.example.com', query: 'SELECT 1' }))).toEqual({ from: 'clickhouse', address: 'https://ch.example.com', query: 'SELECT 1' });
    expect(sourceOfVersion(version('link', { address: 'https://example.com/a.csv' }))).toEqual({ from: 'link', address: 'https://example.com/a.csv' });
  });
  it('asks for a file when there is nothing to read again', () => {
    for (const v of [version('file'), version(undefined), version('link'), version('clickhouse', { address: 'https://ch.example.com' })]) expect(sourceOfVersion(v)).toBeNull();
  });
});

describe('product.refresh', () => {
  it('is for a person only', () => {
    expect(toolsFor('user').map((t) => t.id)).toContain('product.refresh');
    for (const by of ['model', 'rule'] as const) expect(toolsFor(by).map((t) => t.id)).not.toContain('product.refresh');
  });
});
