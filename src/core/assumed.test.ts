import { describe, expect, it } from 'vitest';
import { assumedWords, isAssumed } from './brief';

describe('What counts as assumed', () => {
  it('is a value nobody agreed to, as a dashboard or as it is stored', () => {
    expect([isAssumed({ value: 'a', status: 'assumed' }), isAssumed({ value: 'a', confirmed: false })]).toEqual([true, true]);
    expect([isAssumed({ value: 'a', status: 'confirmed' }), isAssumed({ value: 'a', confirmed: true }), isAssumed({ value: null, status: 'open' }), isAssumed({ value: null, confirmed: false }), isAssumed({ value: 'a', status: 'assumed' }, true)]).toEqual([false, false, false, false, false]);
  });
  it('is said the same way everywhere', () => expect([assumedWords(1), assumedWords(9)]).toEqual(['1 assumed definition', '9 assumed definitions']));
});
