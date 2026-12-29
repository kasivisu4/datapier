import { describe, expect, it } from 'vitest';
import type { Filter } from './filter';
import { forAddress, linkHash, MAX_LINK_CHARS, readFilters, splitHash } from './filterLink';
import { productIdIn, shareIdIn } from './share';

const ID = '123e4567-e89b-12d3-a456-426614174000';
const filters: Filter[] = [{ role: 'grade', keep: ['A', 'B'] }, { field: 'loan_amount', min: 1000, max: 5000 }, { field: 'city', drop: ['Zürich & Genève = 100%'], label: 'Été' }];

describe('filters in the address', () => {
  it('come back as they went, whatever letters they hold', () => {
    const hash = linkHash('', filters);
    expect(hash).toMatch(/^#f=[A-Za-z0-9_-]+$/);
    expect(readFilters(hash)).toEqual(filters);
  });
  it('sit beside what the address opens, which is still found', () => {
    const product = linkHash(`#product=${ID}`, filters), shared = linkHash(`#share=${ID}`, filters);
    expect(splitHash(product).opens).toBe(`#product=${ID}`);
    expect(productIdIn(product)).toBe(ID);
    expect(shareIdIn(shared)).toBe(ID);
    expect(readFilters(product)).toEqual(filters);
  });
  it('tell none apart from nothing said', () => {
    expect(readFilters(linkHash('', []))).toEqual([]);
    expect(readFilters(linkHash('', null))).toBeNull();
    expect(readFilters('')).toBeNull();
  });
  it('are not read from an address someone made up', () => {
    const made = (json: unknown) => `#f=${btoa(JSON.stringify(json))}`;
    for (const hash of ['#f=!!!', '#f=abc', made({}), made([{ keep: ['a'] }]), made([{ field: 'a', sql: 'DROP TABLE raw' }]), `#f=${'a'.repeat(MAX_LINK_CHARS + 1)}`]) expect(readFilters(hash)).toBeNull();
  });
  it('leave out the private ones and what does not fit', () => {
    expect(forAddress(filters, (f) => 'field' in f && f.field === 'city')).toEqual({ filters: filters.slice(0, 2), leftOut: 1 });
    const long: Filter = { field: 'x', keep: Array.from({ length: 500 }, (_, i) => `value number ${i}`) };
    const out = forAddress([long, filters[0]], () => false);
    expect(out).toEqual({ filters: [filters[0]], leftOut: 1 });
  });
});
