import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeRunner, fakeStorage } from './fakeRunner';

const storage = fakeStorage();
vi.stubGlobal('sessionStorage', storage);
vi.stubGlobal('location', new URL('http://localhost/'));
const { callRunner, connectRunner, disconnectRunner, mayReach, saveSnapshot, useRunner } = await import('./runner');
const { useLog } = await import('./log');

let runner: ReturnType<typeof fakeRunner>;
beforeEach(() => {
  runner = fakeRunner({ forecast: () => ({ rows: [{ predicted: 987654 }] }) });
  vi.stubGlobal('fetch', runner.fetch);
  disconnectRunner();
  useLog.setState({ entries: [] });
});

describe('The model runner', () => {
  it('is asked over MCP with a reference: the numbers are in neither the message nor the log', async () => {
    await connectRunner(' right ');
    const data = await saveSnapshot([{ name: 'value', type: 'number' }], '987654\n');
    await callRunner('forecast', { data, periods: 3 });
    expect(await (runner.snapshots()[0].init.body as Blob).text()).toBe('987654\n');
    const [call] = runner.calls('forecast');
    expect(call).toMatchObject({ path: '/mcp', args: { data: { kind: 'local', hash: 'hash-1' }, periods: 3 } });
    expect(call.init.body).not.toContain('987654');
    expect(JSON.stringify(useLog.getState().entries)).not.toContain('987654');
  });
  it('sends nothing until a person has pasted its code, and says what to do', async () => {
    await expect(callRunner('forecast', {})).rejects.toThrow(/No model runner is connected.*Predictions in Settings/);
    expect(runner.sent).toEqual([]);
  });
  it('does not keep a wrong code', async () => {
    await connectRunner('wrong');
    expect(useRunner.getState()).toMatchObject({ status: 'off', error: expect.stringContaining('not the code') });
    expect(storage.kept.size).toBe(0);
  });
  it('says how to start it when nothing answers', async () => {
    runner.on = false;
    await connectRunner('right');
    expect(useRunner.getState()).toMatchObject({ status: 'off', error: expect.stringContaining('uv run') });
  });
  it('tells apart what is wrong, so the menu can say what to do', async () => {
    const problem = async (code = 'right') => { await connectRunner(code); return useRunner.getState().problem; };
    expect(await problem('wrong')).toBe('code');
    runner.on = false;
    expect(await problem()).toBe('missing');
    vi.stubGlobal('fetch', async () => new Response('<html>', { status: 200 }));
    expect(await problem()).toBe('port');
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    expect(await problem()).toBe('port');
    vi.stubGlobal('fetch', runner.fetch);
    runner.on = true;
    expect(await problem()).toBeUndefined();
  });
  it('knows when the browser will ask the person, or has been told no', async () => {
    const site = (state: string) => { vi.stubGlobal('location', new URL('https://example.org/')); vi.stubGlobal('navigator', { permissions: { query: async () => ({ state }) } }); };
    expect(await mayReach()).toBe('yes');
    site('prompt'); expect(await mayReach()).toBe('ask');
    site('granted'); expect(await mayReach()).toBe('yes');
    site('denied'); expect(await mayReach()).toBe('no');
    runner.on = false;
    await connectRunner('right');
    expect(useRunner.getState().problem).toBe('blocked');
    vi.stubGlobal('location', new URL('http://localhost/'));
  });
  it('passes on why it refused', async () => {
    await connectRunner('right');
    runner.tools.forecast = () => { throw new Error('There are only 2 complete periods.'); };
    await expect(callRunner('forecast', {})).rejects.toThrow(/^There are only 2 complete periods\.$/);
  });
  it('keeps a case a person typed out of the log', async () => {
    await connectRunner('right');
    runner.tools.predict_one = () => ({ prediction: 0.1 });
    await callRunner('predict_one', { model_id: 'm', row: { income: 424242 } });
    expect(runner.calls('predict_one')[0].args).toMatchObject({ row: { income: 424242 } });
    expect(JSON.stringify(useLog.getState().entries)).not.toContain('424242');
  });
});
