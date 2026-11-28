import { describe, expect, it } from 'vitest';
import { s } from './schema';
import { defineTool, invoke, needsApproval, visibleTo } from './tool';

const calls: unknown[] = [];
const setColor = defineTool<{ color: 'red' | 'blue'; note?: string }, { colors: readonly ('red' | 'blue')[] }>({
  id: 'demo.setColor', group: 'demo', summary: 'Set a color.', keywords: ['color'], effect: 'view', model: true,
  args: (c) => s.object({ color: s.oneOf(c.colors), note: s.string() }, ['note']),
  run: (args, _c, by) => { calls.push({ args, by }); return 'done'; },
});
const confirm = defineTool<Record<string, never>, unknown>({
  id: 'demo.confirm', group: 'demo', summary: 'Confirm.', keywords: [], effect: 'meaning', model: false,
  args: () => s.object({}), run: () => 'confirmed',
});
const ctx = { colors: ['red', 'blue'] as const };

describe('invoke', () => {
  it('runs a valid call and passes who called', async () => {
    expect(await invoke(setColor as never, { color: 'red' }, 'model', ctx)).toEqual({ ok: true, result: 'done' });
    expect(calls.at(-1)).toEqual({ args: { color: 'red' }, by: 'model' });
  });

  it('refuses a person-only Tool from the model, but not from a person', async () => {
    expect(await invoke(confirm as never, {}, 'model', ctx)).toMatchObject({ ok: false, refused: true });
    expect(await invoke(confirm as never, {}, 'rule', ctx)).toMatchObject({ ok: false, refused: true });
    expect(await invoke(confirm as never, {}, 'user', ctx)).toEqual({ ok: true, result: 'confirmed' });
  });

  it('checks arguments against the schema built from the current state', async () => {
    expect(await invoke(setColor as never, { color: 'green' }, 'user', ctx)).toMatchObject({ ok: false, error: 'color must be one of: red, blue.' });
    expect(await invoke(setColor as never, { color: 'red', size: 3 }, 'user', ctx)).toMatchObject({ ok: false, error: 'arguments has an unknown field "size".' });
    expect(await invoke(setColor as never, {}, 'user', ctx)).toMatchObject({ ok: false, error: 'color is required.' });
  });

  it('turns a thrown error into a result', async () => {
    const boom = defineTool({ ...confirm, model: true, run: () => { throw new Error('nope'); } });
    expect(await invoke(boom as never, {}, 'model', ctx)).toEqual({ ok: false, error: 'nope' });
  });

  it('reports an unknown Tool', async () => {
    expect(await invoke(undefined, {}, 'model', ctx)).toMatchObject({ ok: false, refused: true });
  });

  it('hides person-only Tools from the model', () => {
    expect(visibleTo([setColor, confirm], 'model').map((t) => t.id)).toEqual(['demo.setColor']);
    expect(visibleTo([setColor, confirm], 'user')).toHaveLength(2);
  });
});

describe('schema', () => {
  it('gives the JSON schema a model is constrained by', () => {
    expect(setColor.args(ctx).json).toEqual({
      type: 'object', additionalProperties: false, required: ['color'],
      properties: { color: { type: 'string', enum: ['red', 'blue'] }, note: { type: 'string' } },
    });
  });

  it('explains an empty choice instead of listing nothing', () => {
    const r = s.oneOf([]).parse('x', 'tile');
    expect(r).toEqual({ ok: false, error: 'tile has nothing to choose from right now.' });
  });
});

describe('Question mode', () => {
  it('Grill proposes any change, Hybrid only meaning, Auto nothing; reading never needs approval', () => {
    const view = new Set(['view'] as const), meaning = new Set(['meaning'] as const), read = new Set(['read'] as const);
    expect([needsApproval('grill', view), needsApproval('grill', meaning), needsApproval('grill', read)]).toEqual([true, true, false]);
    expect([needsApproval('hybrid', view), needsApproval('hybrid', meaning)]).toEqual([false, true]);
    expect([needsApproval('auto', view), needsApproval('auto', meaning)]).toEqual([false, false]);
  });
});
