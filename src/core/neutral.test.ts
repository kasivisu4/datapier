// The core, engine, app, prompts and UI must stay domain-neutral.
// Domain words belong only in src/domain/<pack>.ts.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const NEUTRAL_DIRS = ['src/core', 'src/engine', 'src/app', 'src/llm', 'src/spec', 'src/ui', 'src/tools'];
const DOMAIN_WORDS = /\b(loans?|lending|lender|borrower|default_def|default rate|charged off|delinquen\w*|days past due|cohort_month|interest rate|grade)\b/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(p) && !p.endsWith('.test.ts') ? [p] : [];
  });
}

describe('domain neutrality', () => {
  it('has no domain words outside src/domain', () => {
    const hits = NEUTRAL_DIRS.flatMap(files).flatMap((f) =>
      readFileSync(f, 'utf8').split('\n').map((line, i) => ({ f, i: i + 1, line })).filter(({ line }) => DOMAIN_WORDS.test(line)),
    );
    expect(hits.map(({ f, i, line }) => `${f}:${i} ${line.trim()}`)).toEqual([]);
  });
});
