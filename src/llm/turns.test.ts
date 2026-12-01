import { describe, expect, it } from 'vitest';
import { asksOnly, earlierText, madeUpLine, measureHint, promptNumbers } from './turns';

describe('Numbers a model may place on a chart', () => {
  it('reads the numbers in a prompt', () => {
    expect(promptNumbers('add a goal line at 0.1 and a target of 1,200 (12%)')).toEqual([0.1, 1200, 12]);
  });
  it('refuses a line at a number the person never gave, and points to overall', () => {
    const args = (value: number) => ({ tile: 't', notes: [{ kind: 'line', value, label: 'Average' }] });
    expect(madeUpLine('chart.annotate', args(10.5), 'annotate the average value')).toContain('overall: true');
    expect(madeUpLine('chart.annotate', args(12), 'add a goal line at 12%')).toBeNull();
    expect(madeUpLine('chart.annotate', { tile: 't', notes: [{ kind: 'line', overall: true, label: 'Average' }] }, 'mark the average')).toBeNull();
    expect(madeUpLine('chart.update', args(10.5), 'anything')).toBeNull();
  });
});

describe('Earlier turns', () => {
  it('lists prompt and reply pairs, dropping the oldest to fit', () => {
    const turns = [{ prompt: 'make it dots', reply: 'Changed it to a dot plot.' }, { prompt: 'bigger', reply: 'Made it full width.' }];
    expect(earlierText(turns)).toContain('Person: bigger\nYou: Made it full width.');
    expect(earlierText([])).toBe('');
    const long = Array.from({ length: 40 }, (_, i) => ({ prompt: `prompt ${i} ${'x'.repeat(60)}`, reply: 'ok' }));
    const text = earlierText(long, 200);
    expect(text).toContain('prompt 39');
    expect(text).not.toContain('prompt 0 ');
  });
});

describe('A measure selected as a column', () => {
  const measures = [{ id: 'avg_score', sql: 'avg(score)' }];
  it('says to write the formula instead', () => {
    const hint = measureHint('The SQL did not run: Referenced column "avg_score" not found in FROM clause!', measures);
    expect(hint).toContain('is a measure, not a column: write its formula, avg(score) AS avg_score');
  });
  it('leaves other errors alone', () => {
    expect(measureHint('Referenced column "zzz" not found in FROM clause!', measures)).toBe('Referenced column "zzz" not found in FROM clause!');
  });
});

describe('A prompt that only asks', () => {
  it('is a question, so it may change nothing', () => {
    expect(asksOnly('Which 5 groups have the highest rate?')).toBe(true);
    expect(asksOnly('how many rows are there')).toBe(true);
  });
  it('is not when it asks for a change', () => {
    for (const p of ['can you filter out the north?', 'which is highest? highlight it', 'how about making it bigger', '@"A chart" top 5']) expect(asksOnly(p)).toBe(false);
  });
});
