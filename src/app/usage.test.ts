import { describe, expect, it } from 'vitest';
import type { LogEntry } from './log';
import { usageOf, usageWords } from './usage';

let id = 0;
const call = (at: number, ms: number | undefined, usage?: object, more: Partial<LogEntry> = {}): LogEntry => ({
  id: ++id, at, ms, kind: 'model', source: 'Run step 0', title: 'POST /chat/completions', status: ms === undefined ? 'pending' : 'ok', run: 'r1',
  response: { status: 200, body: usage ? { usage } : {} }, ...more,
});

describe('usage of one reply', () => {
  it('adds the tokens of every call, and times from the first request to the last reply', () => {
    const u = usageOf([call(1000, 2000, { prompt_tokens: 1500, completion_tokens: 120 }), call(4000, 2400, { prompt_tokens: 340, completion_tokens: 92 })])!;
    expect(u).toEqual({ calls: 2, ms: 5400, input: 1840, output: 212, unreported: 0 });
    expect(usageWords(u).short).toBe('5.4 s · 2,052 tokens');
    expect(usageWords(u).long).toBe('2 model calls in 5.4 s, from the first request to the last reply. 1,840 tokens sent, 212 in replies.');
  });

  it('says nothing while a call is still waiting', () => {
    expect(usageOf([call(0, 900, { prompt_tokens: 1, completion_tokens: 1 }), call(1000, undefined)])).toBeNull();
    expect(usageOf([])).toBeNull();
  });

  it('never guesses tokens a server did not report', () => {
    const none = usageOf([call(0, 800)])!;
    expect(usageWords(none).short).toBe('0.8 s');
    expect(usageWords(none).long).toMatch(/did not say how many tokens/);
    const some = usageOf([call(0, 800, { prompt_tokens: 100, completion_tokens: 20 }), call(900, 300)])!;
    expect(usageWords(some).short).toBe('1.2 s · at least 120 tokens');
    expect(usageWords(some).long).toMatch(/1 of the calls did not report tokens/);
  });

  it('counts failed calls, and leaves out requests that were not to a model', () => {
    const u = usageOf([call(0, 500, undefined, { status: 'error' }), call(0, 9000, undefined, { kind: 'sql' })])!;
    expect(u).toMatchObject({ calls: 1, ms: 500 });
  });

  it('writes long waits in seconds and minutes', () => {
    expect(usageWords(usageOf([call(0, 42_300)])!).short).toBe('42 s');
    expect(usageWords(usageOf([call(0, 135_000)])!).short).toBe('2 min 15 s');
  });
});
