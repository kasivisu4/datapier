// What a published number was made with. A Version keeps its specs and not their SQL, so the SQL has to come out the same
// years later: each compiler that wrote any stays here under its number, and golden tests hold what each writes.
import type { DomainPack } from '../core/pack';
import { compile, compileQuery, compileQuestion } from './compile';

/** The version of the spec language: what a stored spec may say. Raised when an old spec would be read differently. */
export const SPEC_FORMAT = 1;

/**
 * The version of the compiler. Raise it when a change alters the SQL of a spec that compiled before: keep the old code,
 * add the new one to COMPILERS, and write golden files for it (see golden.data.test.mjs).
 */
export const COMPILER_VERSION = 1;

export interface Compiler { compile: typeof compile; compileQuery: typeof compileQuery; compileQuestion: typeof compileQuestion }

const COMPILERS: Readonly<Record<number, Compiler>> = { 1: { compile, compileQuery, compileQuestion } };

/** What made the numbers. A pack is part of it: packs write the SQL behind definitions and measures. */
export interface MadeWith { format: number; compiler: number; pack: { id: string; version: number } }

export const madeWith = (pack: Pick<DomainPack, 'id' | 'version'>): MadeWith => ({ format: SPEC_FORMAT, compiler: COMPILER_VERSION, pack: { id: pack.id, version: pack.version } });

export class VersionError extends Error {}

const TOO_NEW = 'was made with a newer version of DataPier. Reload the page to get it.';

/**
 * The compiler and pack that made it. Never the nearest one: other SQL could give other numbers under the name of the
 * person who checked these.
 */
export function madeBy(made: MadeWith, packs: readonly DomainPack[]): { compiler: Compiler; pack: DomainPack } {
  if (made.format > SPEC_FORMAT || made.compiler > COMPILER_VERSION) throw new VersionError(`This ${TOO_NEW}`);
  const compiler = made.format >= 1 && Object.hasOwn(COMPILERS, made.compiler) ? COMPILERS[made.compiler] : undefined;
  if (!compiler) throw new VersionError(`This names version ${made.format} of the spec format and ${made.compiler} of the compiler, which don't exist.`);
  const own = packs.filter((p) => p.id === made.pack.id);
  const pack = own.find((p) => p.version === made.pack.version);
  if (pack) return { compiler, pack };
  if (own.length && own.every((p) => p.version < made.pack.version)) throw new VersionError(`This ${TOO_NEW}`);
  throw new VersionError(`This uses version ${made.pack.version} of the Domain pack "${made.pack.id}", which this version of DataPier doesn't have.`);
}
