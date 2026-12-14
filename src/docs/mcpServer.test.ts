// The MCP server as an agent meets it: the real file in its own process, with this test as both the agent and the tab.
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import catalog from './tools.json';

interface Reply { id: number; result?: any; error?: { code: number; message: string } }
let server: ChildProcess, base: string;
const replies = new Map<number, (r: Reply) => void>();
let n = 0;
const ask = (method: string, params: unknown = {}) => new Promise<Reply>((done) => {
  replies.set(++n, done);
  server.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
});
const call = (name: string, args: unknown = {}) => ask('tools/call', { name, arguments: args });

/** A tab that answers calls with `answer`, or never if it gives nothing. Resolves once connected. */
async function openTab(answer: (c: { tool: string; args: unknown }) => { ok: boolean; text: string } | null) {
  const stop = new AbortController(), events: any[] = [];
  const res = await fetch(`${base}/tab`, { headers: { Origin: 'http://localhost:5178' }, signal: stop.signal });
  void (async () => {
    let text = '';
    for await (const part of res.body!.pipeThrough(new TextDecoderStream()) as unknown as AsyncIterable<string>) {
      text += part;
      for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) {
        const e = JSON.parse(text.slice(6, i));
        events.push(e);
        const a = e.type === 'call' && answer(e);
        if (a) await fetch(`${base}/reply`, { method: 'POST', headers: { Origin: 'http://localhost:5178' }, body: JSON.stringify({ id: e.id, ...a }) });
      }
    }
  })().catch(() => {});
  await expect.poll(() => events.length).toBeGreaterThan(0);
  return { events, close: () => stop.abort() };
}

beforeAll(async () => {
  const port = await new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address() as { port: number }; s.close(() => ok(p)); }); });
  base = `http://localhost:${port}`;
  server = spawn(process.execPath, ['mcp/datapier-mcp.mjs'], { env: { ...process.env, DATAPIER_PORT: String(port), DATAPIER_FIRST_WAIT: '0' } });
  createInterface({ input: server.stdout! }).on('line', (l) => { const r = JSON.parse(l) as Reply; replies.get(r.id)?.(r); });
  await new Promise((ok) => server.stderr!.once('data', ok));
});
afterAll(() => { server.kill(); });

describe('The MCP server', () => {
  it('introduces itself, and answers with a version of MCP both know', async () => {
    const r = await ask('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'test-agent' } });
    expect(r.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'datapier', version: catalog.version } });
    expect((await ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion).toBe('2025-11-25');
  });
  it('offers every Tool an AI may use, none that only a person may, and says which only read', async () => {
    const { tools } = (await ask('tools/list')).result;
    expect(tools.map((t: any) => t.title)).toEqual(catalog.tools.filter((t) => t.who !== 'person').map((t) => t.id));
    for (const t of tools) expect(t.inputSchema.type).toBe('object');
    expect(tools.find((t: any) => t.name === 'data_query').annotations.readOnlyHint).toBe(true);
    expect(tools.find((t: any) => t.name === 'filter_set').annotations.readOnlyHint).toBe(false);
  });
  it('says how to connect when no tab is', async () => {
    expect((await call('dashboard_read')).result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('DataPier is not connected') }] });
  });
  it('refuses a Tool only a person may use, and unknown methods', async () => {
    expect((await call('history_undo')).error?.code).toBe(-32602);
    expect((await ask('resources/list')).error?.code).toBe(-32601);
    expect((await ask('constructor')).error?.code).toBe(-32601);
  });
  it('passes a call to the tab and its answer back', async () => {
    const tab = await openTab((c) => ({ ok: c.tool === 'filter.clear', text: JSON.stringify(c.args) }));
    expect((await call('filter_clear', { on: 'all' })).result).toEqual({ isError: false, content: [{ type: 'text', text: '{"on":"all"}' }] });
    expect((await call('sql_run', { sql: 'x' })).result.isError).toBe(true);
    tab.close();
  });
  it('answers a call the tab left open when it closed', async () => {
    const tab = await openTab(() => null);
    const waiting = call('dashboard_read');
    await expect.poll(() => tab.events.some((e) => e.type === 'call')).toBe(true);
    tab.close();
    expect((await waiting).result).toMatchObject({ isError: true });
  });
  it('uses the tab turned on last, and tells the other', async () => {
    const a = await openTab(() => ({ ok: true, text: 'first' })), b = await openTab(() => ({ ok: true, text: 'second' }));
    await expect.poll(() => a.events.some((e) => e.type === 'replaced')).toBe(true);
    expect((await call('dashboard_read')).result.content[0].text).toBe('second');
    b.close();
  });
  it('lets no other website connect or answer', async () => {
    for (const headers of [{ Origin: 'https://evil.example' }, { Origin: 'http://localhost.evil.example' }, {}] as Record<string, string>[]) {
      expect((await fetch(`${base}/tab`, { headers })).status).toBe(403);
      expect((await fetch(`${base}/reply`, { method: 'POST', headers, body: '{}' })).status).toBe(403);
    }
    expect((await fetch(`${base}/tab`, { method: 'OPTIONS', headers: { Origin: 'https://kasivisu4.github.io' } })).headers.get('access-control-allow-origin')).toBe('https://kasivisu4.github.io');
  });
});
