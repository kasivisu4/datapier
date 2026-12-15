import { describe, expect, it } from 'vitest';
import { splitThinking, streamReader, thinkingSplitter } from './thinking';

const sse = (deltas: object[], extra: object[] = []) =>
  [...deltas.map((delta) => ({ choices: [{ index: 0, delta, finish_reason: null }] })), { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }, ...extra]
    .map((c) => `data: ${JSON.stringify({ id: 'c1', model: 'm', ...c })}\n\n`).join('') + 'data: [DONE]\n\n';

/** A clock that moves one second each time it is read. */
const ticking = () => { let t = 0; return () => (t += 1000); };

describe('splitThinking', () => {
  it('takes reasoning_content out of the answer', () => {
    expect(splitThinking({ content: '{"a":1}', reasoning_content: 'Let me think.' })).toMatchObject({ answer: '{"a":1}', thinking: 'Let me think.', fieldThinking: 'Let me think.' });
  });

  it('takes a reasoning field too', () => {
    expect(splitThinking({ content: 'Hi', reasoning: 'Greet them.' })).toMatchObject({ answer: 'Hi', thinking: 'Greet them.' });
  });

  it('takes <think> tags at the start of content', () => {
    expect(splitThinking({ content: '  <think>\nSum the rows.\n</think>\n\n{"sql":"SELECT 1"}' })).toMatchObject({ answer: '{"sql":"SELECT 1"}', thinking: 'Sum the rows.', fieldThinking: '' });
  });

  it('takes thinking ended by a lone </think> when the tag opened in the prompt', () => {
    expect(splitThinking({ content: 'Sum the rows.\n</think>\n{"x":2}' })).toMatchObject({ answer: '{"x":2}', thinking: 'Sum the rows.' });
  });

  it('leaves a reply cut off mid-thought with no answer', () => {
    expect(splitThinking({ content: '<think>Still going' })).toMatchObject({ answer: '', thinking: 'Still going' });
  });

  it('gives nothing when the model did not think', () => {
    const s = splitThinking({ content: 'Plain answer, no <think> here.' });
    expect(s).toMatchObject({ answer: 'Plain answer, no <think> here.', thinking: '' });
    expect(s.thinkingMs).toBeUndefined();
  });

  it('has no time for a reply that came whole', () => {
    expect(splitThinking({ content: '<think>a</think>b' }).thinkingMs).toBeUndefined();
  });
});

describe('thinkingSplitter, chunk by chunk', () => {
  it('splits a <think> tag cut between chunks', () => {
    const s = thinkingSplitter(ticking());
    for (const c of ['<th', 'ink>Fir', 'st this.</th', 'in', 'k>', '{"done"', ':true}']) s.push({ content: c });
    expect(s.done(true)).toMatchObject({ answer: '{"done":true}', thinking: 'First this.' });
  });

  it('does not mistake a "<" in the answer for a tag', () => {
    const s = thinkingSplitter();
    for (const c of ['<', 'b>bold</b>']) s.push({ content: c });
    expect(s.done(true)).toMatchObject({ answer: '<b>bold</b>', thinking: '' });
  });

  it('times the thinking from the first thought to the first word of the answer', () => {
    const s = thinkingSplitter(ticking());
    s.push({ reasoning_content: 'one' }); // 1 s
    s.push({ reasoning_content: ' two' }); // 2 s
    s.push({ content: 'Answer' }); // 3 s
    s.push({ content: ' more' });
    expect(s.done(true)).toMatchObject({ answer: 'Answer more', thinking: 'one two', thinkingMs: 2000 });
  });
});

describe('streamReader', () => {
  it('puts a streamed reply with reasoning_content back together', () => {
    const r = streamReader(ticking());
    const text = sse([{ role: 'assistant', reasoning_content: 'The' }, { reasoning_content: ' user' }, { content: '5' }, { content: '1' }], [{ choices: [], usage: { prompt_tokens: 3, completion_tokens: 4, completion_tokens_details: { reasoning_tokens: 2 } } }]);
    // Cut anywhere, even inside a line.
    for (let i = 0; i < text.length; i += 7) r.push(text.slice(i, i + 7));
    const { body, split } = r.done();
    expect(split).toMatchObject({ answer: '51', thinking: 'The user' });
    expect(split.thinkingMs).toBeGreaterThan(0);
    expect(body).toMatchObject({ choices: [{ message: { content: '51', reasoning_content: 'The user' }, finish_reason: 'stop' }], usage: { completion_tokens: 4 } });
  });

  it('keeps <think> tags in the logged content but not in the answer', () => {
    const r = streamReader();
    r.push(sse([{ content: '<think>hm' }, { content: 'm</thi' }, { content: 'nk>ok' }]));
    const { body, split } = r.done();
    expect(split).toMatchObject({ answer: 'ok', thinking: 'hmm' });
    expect((body.choices as any)[0].message).toEqual({ role: 'assistant', content: '<think>hmm</think>ok' });
  });

  it('adds no reasoning when there was none', () => {
    const r = streamReader();
    r.push(sse([{ content: 'Just this' }]));
    const { body, split } = r.done();
    expect(split.thinking).toBe('');
    expect((body.choices as any)[0].message).toEqual({ role: 'assistant', content: 'Just this' });
  });
});
