import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
const chatJson = vi.hoisted(() => vi.fn());
vi.mock('./client', async (real) => ({ ...(await real<typeof import('./client')>()), chatJson }));
const { LIMITS, forModel, resultsText, runModel } = await import('./run');

const rows = Array.from({ length: 20 }, (_, i) => ({ state: `S${i}`, default_rate: 6.123456789012345 - i / 10 }));
const answer = (n = 0) => ({ tool: 'answer.show', args: { question: `q${n}` }, ok: true, result: forModel('answer.show', { answer: 'a', rows }, true) });
const refused = { tool: 'chart.annotate', args: { tile: 't' }, ok: false, result: 'refused' };

describe('what a model reads back', () => {
  it('gets every row of a 20-row ranking, the last one too', () => {
    expect(answer().result).toContain('"S0"');
    expect(answer().result).toContain('"S19"');
  });

  it('gets both ends of a longer result, so a trend is not read up to its middle', () => {
    const months = Array.from({ length: 34 }, (_, i) => ({ month: `M${i}`, rate: i }));
    const seen = JSON.parse(forModel('answer.show', { rows: months }, true));
    expect([seen.firstRows[0].month, seen.lastRows.at(-1).month, seen.rowCount]).toEqual(['M0', 'M33', 34]);
    expect(seen.notShown).toContain('14 rows');
    // The highest is in the middle, which it isn't shown.
    const peak = JSON.parse(forModel('answer.show', { rows: months.map((m, i) => ({ ...m, rate: i === 15 ? 99 : i + 1 })) }, true));
    expect(peak.ofAllRows).toEqual({ rate: { lowest: { month: 'M0', rate: 1 }, highest: { month: 'M15', rate: 99 } } });
    expect(forModel('answer.show', { rows: months }, false)).not.toContain('M0');
  });

  it('still has the rows after another step', () => {
    expect(resultsText([{ step: 1, calls: [answer()] }, { step: 2, calls: [refused] }])).toContain('"S19"');
  });

  it('gives up the oldest rows first when there are too many, and keeps the latest step', () => {
    const text = resultsText([1, 2, 3, 4, 5, 6].map((n) => ({ step: n, calls: [answer(n)] })));
    expect(text).toContain('{"question":"q6"} → ok: ');
    expect(text).not.toContain('{"question":"q1"} → ok: ');
  });

  it('does not show values to a model that may not see them', () => {
    expect(forModel('answer.show', { answer: 'a', rows }, false)).not.toContain('S0');
  });
});

describe('a run that keeps being refused', () => {
  const say = (message: string) => ({ calls: [], done: true, message });
  const call = (tool: string, args: Record<string, unknown>) => ({ calls: [{ tool, args }], done: false, message: '' });
  const show = call('answer.show', { question: 'q', sql: 'SELECT 1', title: 'T', chart: 'bar', explanation: 'e' });
  const highlight = call('chart.annotate', { tile: 't', notes: [] });
  const llm = { provider: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'm', apiKey: '', shareValues: true } as never;
  const start = async (text: string, replies: unknown[], exec: (tool: string) => unknown) => {
    chatJson.mockReset();
    // The last reply repeats, as a small model does.
    replies.forEach((r, i) => (i < replies.length - 1 ? chatJson.mockResolvedValueOnce(r) : chatJson.mockResolvedValue(r)));
    return runModel(llm, text, undefined, () => {}, async (tool) => exec(tool) as never);
  };
  const rowsBack = () => ({ ok: true, result: { rows: [{ grade: 'E', rate: 13.6 }] } });
  const internal = /answer\.show|answer\.forecast|The person/;

  it('asks for the answer in words once it has the rows', async () => {
    const r = await start('What is the rate by grade?', [show, highlight, highlight, say('Grade E is highest at 13.6%.')], rowsBack);
    expect(r.message).toBe('Grade E is highest at 13.6%.');
    // That step can call nothing.
    expect(chatJson.mock.lastCall![2].schema.properties.calls.maxItems).toBe(0);
  });
  it('never gives the refusal as the answer, even when the model never stops', async () => {
    const r = await start('What is the rate by grade?', [show, highlight], rowsBack);
    expect(r.message).toBe('The chart has the answer.');
    expect(chatJson.mock.calls.length).toBeLessThanOrEqual(LIMITS.steps);
  });
  it('can always answer a question from the data, however it is worded', async () => {
    for (const q of ['Is the default rate rising?', 'Why is grade E so high?']) {
      const r = await start(q, [show, say('It fell.')], rowsBack);
      expect(r.calls.map((c) => [c.tool, c.ok]), q).toEqual([['answer.show', true]]);
    }
  });
  it('turns to the past when a prediction fails', async () => {
    const forecast = call('answer.forecast', { question: 'q', measure: 'rows', periods: 3 });
    const r = await start('Is the rate rising?', [forecast, forecast, show, say('It fell from 14% to 2%.')], (tool) => (tool === 'answer.show' ? rowsBack() : { ok: false, error: 'No model runner is connected.' }));
    expect(r.message).toBe('It fell from 14% to 2%.');
    expect(r.why).toBeUndefined();
  });
  it('asks and changes nothing more once it is stopped', async () => {
    chatJson.mockReset();
    chatJson.mockResolvedValue({ calls: [...show.calls, { tool: 'answer.show', args: { ...show.calls[0].args, sql: 'SELECT 2' } }], done: false, message: '' });
    const stop = new AbortController(), ran: string[] = [];
    const exec = async (tool: string) => { ran.push(tool); stop.abort(); return rowsBack() as never; };
    await expect(runModel(llm, 'What is the rate by grade?', undefined, () => {}, exec, [], [], undefined, undefined, stop.signal)).rejects.toThrow();
    expect(ran).toEqual(['answer.show']);
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(chatJson.mock.lastCall![3].signal).toBe(stop.signal);
  });
  it('says plainly that it could not, and keeps the reason apart', async () => {
    const forecast = call('answer.forecast', { question: 'q', measure: 'rows', periods: 3 });
    const r = await start('What will it be next year?', [forecast], () => ({ ok: false, error: 'No model runner is connected. The person can start one.' }));
    expect(r.message).toBe("I couldn't make a prediction for this.");
    expect(r.message).not.toMatch(internal);
    expect(r.why).toContain('No model runner is connected');
  });
});
