import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('localStorage', fakeStorage());
const { chatJson } = await import('./client');

type Body = { stream: boolean; messages: { role: string; content: string }[]; response_format?: { type: string } };
const asked: Body[] = [];
/** A model server that answers each request by its body: a refusal, or `null` for a good reply. */
const serve = (refuse: (b: Body) => [number, unknown] | null) => vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body) as Body, no = refuse(body);
  asked.push(body);
  return new Response(JSON.stringify(no ? no[1] : { choices: [{ message: { content: '{"n":1}' } }] }), { status: no?.[0] ?? 200, headers: { 'content-type': 'application/json' } });
});
const ways = () => asked.map((b) => b.response_format?.type ?? 'none');
let model = 0;
/** Each test asks another model: what one takes is remembered. */
const settings = () => ({ baseUrl: 'http://localhost:1234/v1', model: `m${++model}`, apiKey: '', shareValues: false });
const ask = (s = settings()) => chatJson<{ n: number }>(s, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Count.' }], { name: 'count', schema: { type: 'object', properties: { n: { type: 'number' } } } }, { purpose: 'Test' });

const NO_SCHEMA: [number, unknown] = [400, { error: { message: 'response_format json_schema is not supported' } }];
const LM_NO_JSON: [number, unknown] = [400, { error: "'response_format.type' must be 'json_schema' or 'text'" }];
const NOT_LOADED: [number, unknown] = [400, { error: { message: 'Failed to load model "m". Error: aborted' } }];
beforeEach(() => { asked.length = 0; });

describe('The reply format', () => {
  it('is a schema where that works, asked once', async () => {
    serve(() => null);
    expect(await ask()).toEqual({ n: 1 });
    expect(ways()).toEqual(['json_schema']);
  });
  it('falls back to plain JSON on servers that have it, and remembers', async () => {
    serve((b) => (b.response_format?.type === 'json_schema' ? NO_SCHEMA : null));
    const s = settings();
    expect(await ask(s)).toEqual({ n: 1 });
    expect(ways()).toEqual(['json_schema', 'json_object']);
    expect(asked[1].stream).toBe(false);
    await ask(s);
    expect(ways().slice(2)).toEqual(['json_object']);
  });
  it('is none when plain JSON is refused too, with the schema in the prompt', async () => {
    serve((b) => (b.response_format?.type === 'json_schema' ? [400, { error: 'Failed to parse grammar' }] : b.response_format ? LM_NO_JSON : null));
    expect(await ask()).toEqual({ n: 1 });
    expect(ways()).toEqual(['json_schema', 'json_object', 'none']);
    expect(asked[2].messages[0]).toMatchObject({ role: 'system', content: expect.stringMatching(/^Be brief\.\n\nReply with only one JSON object[\s\S]*"n"/) });
    expect(asked[2].messages[1]).toEqual({ role: 'user', content: 'Count.' });
  });
  it('is never plain JSON for a server that said it takes only a schema or text', async () => {
    serve((b) => (b.response_format ? LM_NO_JSON : null));
    await ask();
    expect(ways()).toEqual(['json_schema', 'none']);
  });
});

describe('A failure', () => {
  it('of the model is not asked again in another format, and is told as it is', async () => {
    serve((b) => (b.response_format?.type === 'json_object' ? LM_NO_JSON : NOT_LOADED));
    await expect(ask()).rejects.toThrow(/^The model server answered 400: .*Failed to load model/);
    expect(ways()).toEqual(['json_schema']);
  });
  it('is the first one, not that the fallback was refused', async () => {
    serve((b) => (b.response_format?.type === 'json_schema' ? [400, { error: 'Something odd' }] : LM_NO_JSON));
    await expect(ask()).rejects.toThrow('Something odd');
  });
  it('is what came after the format was refused', async () => {
    serve((b) => (b.response_format ? LM_NO_JSON : NOT_LOADED));
    await expect(ask()).rejects.toThrow('Failed to load model');
  });
  it('in the middle of a stream is a failure too', async () => {
    vi.stubGlobal('fetch', async () => new Response('event: error\ndata: {"error":{"message":"Model unloaded."}}\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    await expect(ask()).rejects.toThrow('Model unloaded.');
  });
});
