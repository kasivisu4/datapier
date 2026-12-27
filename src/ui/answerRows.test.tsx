import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { fakeStorage } from '../app/fakeRunner';
import type { Answer } from '../app/store';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
const { AnswerRows } = await import('./Chat');

const answer = (more: Partial<Answer>) => ({ id: 'a', question: 'q', status: 'done', ...more }) as Answer;
const spec = { question: 'q', title: 't', explanation: '', chart: { mark: 'bar', filter: [{ field: 'plan_tier', keep: ['Enterprise'] }] } } as Answer['spec'];

describe('The rows an answer read', () => {
  it('says which filter is only the answer\'s, and which is the dashboard\'s', () => {
    const own = renderToStaticMarkup(<AnswerRows answer={answer({ spec })} />);
    expect(own).toContain('Only in this answer: plan_tier: Enterprise');
    expect(own).not.toContain('like the dashboard');
    const both = renderToStaticMarkup(<AnswerRows answer={answer({ spec, filtered: { applied: true, filters: ['Region: West'] } })} />);
    expect(both).toContain('Only in this answer: plan_tier: Enterprise');
    expect(both).toContain('Filtered like the dashboard: Region: West');
  });
  it('says nothing when it read every row', () => {
    expect(renderToStaticMarkup(<AnswerRows answer={answer({})} />)).toBe('');
  });
});
