import { describe, expect, it } from 'vitest';
import { PACKS } from '../domain';
import { genericPack } from '../domain/generic';
import { compile } from './compile';
import { COMPILER_VERSION, madeBy, madeWith, SPEC_FORMAT } from './versions';

describe('What a number was made with', () => {
  const now = madeWith(genericPack);
  it('is the spec format, the compiler and the pack, and leads back to them', () => {
    expect(now).toEqual({ format: SPEC_FORMAT, compiler: COMPILER_VERSION, pack: { id: 'generic', version: 1 } });
    for (const p of PACKS) expect(madeBy(madeWith(p), PACKS).pack).toBe(p);
    expect(madeBy(now, PACKS).compiler.compile).toBe(compile);
  });
  it('is never read with another version', () => {
    const newer = /newer version/;
    expect(() => madeBy({ ...now, compiler: COMPILER_VERSION + 1 }, PACKS)).toThrow(newer);
    expect(() => madeBy({ ...now, format: SPEC_FORMAT + 1 }, PACKS)).toThrow(newer);
    expect(() => madeBy({ ...now, pack: { id: 'generic', version: 99 } }, PACKS)).toThrow(newer);
    expect(() => madeBy({ ...now, compiler: 0 }, PACKS)).toThrow(/don't exist/);
    expect(() => madeBy({ ...now, format: 0 }, PACKS)).toThrow(/don't exist/);
    expect(() => madeBy({ ...now, pack: { id: 'toString', version: 1 } }, PACKS)).toThrow(/doesn't have/);
  });
  it('keeps an old pack working beside a new one', () => {
    const next = { ...genericPack, version: 2 };
    expect(madeBy(now, [next, genericPack]).pack).toBe(genericPack);
    expect(() => madeBy(now, [next])).toThrow(/doesn't have/);
  });
});
