import { describe, expect, it } from 'vitest';
import { settledAnswers, settledChat } from './settled';
import type { ChatItem } from './store';

const run = (status: string, more = {}): ChatItem => ({ kind: 'run', id: 'r', status, step: 1, calls: [], ...more }) as ChatItem;

describe('Saved work', () => {
  it('has nothing running and nothing left to approve', () => {
    const [a, b, c] = settledChat([run('running', { draft: 'The rate is' }), run('proposed'), run('done', { message: 'ok' })]) as Extract<ChatItem, { kind: 'run' }>[];
    expect([a.status, a.draft, b.status, c.status]).toEqual(['error', undefined, 'discarded', 'done']);
    expect(settledAnswers({ x: { id: 'x', question: 'q', status: 'thinking' } }).x.status).toBe('error');
  });
  it('has no Retry: what the failed run had changed is forgotten', () => {
    expect(settledChat([run('error', { message: 'It failed.', why: '400', retry: true })])).toEqual([run('error', { message: 'It failed.', why: '400' })]);
  });
  it('never keeps a link: it may hold a key', () => {
    const chat = settledChat([{ kind: 'open', id: 'o', by: 'Claude', link: 'https://x.com/a.csv?token=secret', name: 'a.csv', from: 'x.com', status: 'waiting' }]);
    expect(JSON.stringify(chat)).not.toContain('secret');
    expect(chat[0]).toMatchObject({ status: 'declined', name: 'a.csv' });
  });
});
