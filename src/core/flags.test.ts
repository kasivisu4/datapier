import { describe, expect, it } from 'vitest';
import { blocking, blocks, definitionState, dropped, findFlags, missingUp, readFlag, share, stillConfirmed, type CheckFrom, type Flag } from './flags';

const month = { id: 'partial_month', label: 'The latest month', confirmed: false };
const from = (over: Partial<CheckFrom> = {}): CheckFrom => ({ raw: 1000, brief: 1000, filters: [], missingUp: [], failed: [], ...over });
const found = (over: Partial<CheckFrom>) => findFlags(from(over)).map((f) => [f.kind, f.item, f.severity]);

describe('Rows that go', () => {
  it('without a definition are a warning up to 5%, and an error over it', () => {
    expect(found({})).toEqual([]);
    expect(found({ brief: 999 })).toEqual([['rows_dropped', 'brief', 'warning']]);
    expect(found({ brief: 964 })).toEqual([['rows_dropped', 'brief', 'warning']]);
    expect(found({ brief: 950 })).toEqual([['rows_dropped', 'brief', 'warning']]);
    expect(found({ brief: 949 })).toEqual([['rows_dropped', 'brief', 'error']]);
    expect(found({ brief: 940 })).toEqual([['rows_dropped', 'brief', 'error']]);
  });
  it('by a confirmed definition aren\'t flagged, however many, and by an unconfirmed one are', () => {
    expect(found({ brief: 100, filters: [{ ...month, confirmed: true }] })).toEqual([]);
    expect(found({ brief: 100, filters: [month] })).toEqual([['rows_dropped', 'partial_month', 'error']]);
    // One of two is not enough: nobody can tell which rows are whose.
    expect(found({ brief: 100, filters: [{ ...month, confirmed: true }, { id: 'x', label: 'X', confirmed: false }] })).toEqual([['rows_dropped', 'x', 'error']]);
  });
  it('in the cleaning query are counted apart, and together they decide how bad it is', () => {
    expect(found({ silver: 970, brief: 970 })).toEqual([['rows_dropped', 'silver', 'warning']]);
    expect(found({ silver: 970, brief: 940 })).toEqual([['rows_dropped', 'silver', 'error'], ['rows_dropped', 'brief', 'error']]);
    expect(found({ silver: 970, brief: 940, filters: [{ ...month, confirmed: true }] })).toEqual([['rows_dropped', 'silver', 'warning']]);
    expect(dropped({ raw: 1000, silver: 970, brief: 940, filters: [] })).toMatchObject({ byCleaning: 30, byBrief: 30, unexplained: 60, added: 0 });
  });
  it('say how many in words, and never which', () => {
    expect(findFlags(from({ brief: 940 }))[0].title).toBe('The charts leave out 60 rows (6.0%)');
    expect([share(1, 57_282), share(1, 3), share(0, 0)]).toEqual(['<0.1%', '33.3%', '0.0%']);
  });
});
describe('Other findings', () => {
  it('rows a join repeats are an error over 1%', () => {
    expect(found({ silver: 1010, brief: 1010 })).toEqual([['fan_out', 'silver', 'warning']]);
    expect(found({ silver: 1011, brief: 1011 })).toEqual([['fan_out', 'silver', 'error']]);
  });
  it('a column misses 10 points more than before, not a new one', () => {
    expect(missingUp({ a: 5, b: 5, c: 50 }, { a: 15, b: 14.9, c: 10, d: 100 })).toEqual(['a']);
    expect(found({ missingUp: ['a'], last: 2, failed: [{ id: 'q', question: 'How many?' }] })).toEqual([['missing_up', 'a', 'warning'], ['question_failed', 'q', 'error']]);
  });
  it('all fit what may be stored, whatever a column or a question is called', () => {
    for (const f of findFlags(from({ silver: 900, brief: 700, filters: [{ ...month, label: 'L'.repeat(400) }], missingUp: ['c'.repeat(900)], last: 1, failed: [{ id: 'q', question: 'q'.repeat(2000) }] }))) expect(readFlag(f)).toEqual(f);
  });
});
describe('What keeps a version back', () => {
  const flag = (over: Partial<Flag>): Flag => ({ id: 'f', version: 2, source: 'check', kind: 'rows_dropped', severity: 'error', title: 'x', status: 'open', by: null, at: '', ...over });
  it('is an open error a check or a person found, never a model\'s or a reader\'s', () => {
    expect([flag({}), flag({ source: 'person' }), flag({ source: 'ai' }), flag({ source: 'reader_question' }), flag({ severity: 'warning' }), flag({ status: 'overridden' }), flag({ status: 'resolved' })].map(blocks)).toEqual([true, true, false, false, false, false, false]);
    expect(blocking([flag({}), flag({ version: 1 })], 2)).toHaveLength(1);
  });
});
describe('A definition against the last version', () => {
  const last = { brief: [{ id: 'a', value: 'x', confirmed: true }, { id: 'b', value: 'x', confirmed: false }, { id: 'c', value: 'x', confirmed: false }, { id: 'd', value: null, confirmed: false }], reviews: [{ kind: 'definition' as const, item: 'b' }, { kind: 'text' as const, item: 'c' }] };
  it('is unchanged only when someone had agreed to it', () => {
    const state = (id: string, value: string | null = 'x') => definitionState({ id, value }, last);
    expect([state('a'), state('b'), state('c'), state('a', 'y'), state('d'), state('z'), definitionState({ id: 'a', value: 'x' }, null)]).toEqual(['unchanged', 'unchanged', 'unconfirmed', 'changed', 'new', 'new', 'new']);
  });
  it('stays confirmed when it is, and nothing else becomes so', () => {
    const now = [{ id: 'a', value: 'y', confirmed: false }, { id: 'b', value: 'x', confirmed: false }, { id: 'c', value: 'x', confirmed: false }, { id: 'd', value: null, confirmed: false }, { id: 'e', value: 'x', confirmed: true }];
    expect(stillConfirmed(now, last).map((f) => f.confirmed)).toEqual([false, true, false, false, true]);
  });
});
