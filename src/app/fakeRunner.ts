// A model runner for tests: answers as the real one does (runner/), so the app's tests need no Python.
export interface Sent { path: string; init: RequestInit; tool?: string; args?: Record<string, unknown> }

export function fakeRunner(tools: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  const sent: Sent[] = [];
  let saved = 0;
  const runner = {
    sent, tools,
    /** Off: nothing answers, as when the program isn't started. */
    on: true,
    calls: (tool: string) => sent.filter((s) => s.tool === tool),
    snapshots: () => sent.filter((s) => s.path.startsWith('/snapshots')),
    fetch: async (url: string, init: RequestInit = {}): Promise<Response> => {
      if (!runner.on) throw new TypeError('Failed to fetch');
      const { pathname, search } = new URL(url);
      const entry: Sent = { path: pathname + search, init };
      sent.push(entry);
      if ((init.headers as Record<string, string>).Authorization !== 'Bearer right') return new Response('wrong code', { status: 401 });
      if (pathname === '/hello') return Response.json({ name: 'datapier-runner', version: 'test', folder: '/home/someone/.datapier/runner', kept: 0 });
      if (pathname === '/snapshots') return Response.json({ kind: 'local', id: String(++saved).padStart(16, '0'), hash: `hash-${saved}`, rows: 3 });
      const { params } = JSON.parse(init.body as string);
      entry.tool = params.name;
      entry.args = params.arguments;
      try {
        return Response.json({ result: { structuredContent: await tools[params.name](params.arguments) } });
      } catch (e) {
        return Response.json({ result: { isError: true, content: [{ type: 'text', text: `Error executing tool ${params.name}: ${(e as Error).message}` }] } });
      }
    },
  };
  return runner;
}

/** A sessionStorage for tests, where there is no browser. */
export function fakeStorage() {
  const kept = new Map<string, string>();
  return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
}
