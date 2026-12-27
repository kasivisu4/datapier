// Small things a person relies on: which model sees the data, and whether a pinned answer is filtered.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';
import type { Tile } from '../core/layout';
import { narrowedBy, questionTile } from '../core/questionSpec';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
const { useApp } = await import('../app/store');
const { ModelLines } = await import('./Panels');
const { FilteredBadge } = await import('./FilteredBadge');

const llm = { baseUrl: 'http://localhost:1234/v1', model: '', apiKey: '', shareValues: false };
/** Rendered on a server, a store shows the state it started with. */
const model = (state: object) => { Object.assign(useApp.getInitialState(), { llm, ...state }); return renderToStaticMarkup(<ModelLines />); };
const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('The model under Where your data goes', () => {
  it('is "none connected" without one, with no address and nothing it would see', () => {
    expect(text(model({ llmStatus: 'offline' }))).toBe('Model: none connected');
    // One used before, on a server that is off now.
    expect(text(model({ llmStatus: 'offline', llm: { ...llm, model: 'qwen3-14b' } }))).toBe('Model: none connected');
  });
  it('is named with where it runs once connected', () => {
    const html = text(model({ llmStatus: 'ok', llm: { ...llm, model: 'qwen3-14b' } }));
    expect(html).toContain('Model: qwen3-14b at http://localhost:1234/v1 Local');
    expect(html).toContain('A local model sees');
  });
});

describe('A pinned answer', () => {
  const says = ['Plan tier: Enterprise'];
  const sql: Tile = { id: 'a', source: { kind: 'answer', sql: 'SELECT 1', question: 'q', uses: [] }, patch: {} };
  const spec = questionTile('b', { question: 'q', title: 't', explanation: '', chart: { mark: 'number', y: { measure: 'rows' } } });
  const badge = (t: Tile, where?: string, by = says) => text(renderToStaticMarkup(<FilteredBadge by={narrowedBy(t, where, by)} />));
  it('says which filters of the dashboard narrow it', () => {
    expect(badge(spec)).toBe('Filtered: Plan tier: Enterprise');
    expect(badge(sql, "WHERE plan_tier = 'Enterprise'")).toBe('Filtered: Plan tier: Enterprise');
  });
  it('says nothing without a filter, when its SQL reads around them, or on a chart that isn\'t an answer', () => {
    expect(badge(spec, undefined, [])).toBe('');
    expect(badge(sql, '')).toBe('');
    expect(badge({ id: 'c', source: { kind: 'brief', chartId: 'c' }, patch: {} })).toBe('');
  });
});
