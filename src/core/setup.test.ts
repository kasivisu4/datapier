import { describe, expect, it } from 'vitest';
import { verdict } from './setup';
import type { TrainResult } from './training';

const result = (x: { model?: number; single?: number; beaten?: boolean; predicted?: number; actual?: number }): TrainResult => ({
  rows: { all: 1000, left_out: 0, unknown: 0, trained: 800, tested: 200 }, split: { by: 'time' }, inputs: ['size'], ignored: [], actual: x.actual ?? 0.05,
  model: { loss: 0.2, predicted: x.predicted ?? 0.05, ranking: x.model ?? 0.8 }, average: { loss: 0.3, predicted: 0.05, ranking: 0.5, beaten: true },
  single: { loss: 0.25, predicted: 0.05, ranking: x.single ?? 0.65, beaten: x.beaten ?? true, input: 'size' }, groups: [], drivers: [],
});
const goal = { task: 'yes_no' as const, outcome: 'returned', label: 'returns' };

describe('What a training says', () => {
  it('leads with whether the model is worth using', () => {
    expect(verdict(result({}), goal).headline).toBe('Better than size alone.');
    expect(verdict(result({ model: 0.667 }), goal).headline).toBe('Barely better than size alone.');
    expect(verdict(result({ beaten: false }), goal).headline).toBe('No better than size alone.');
  });
  it('says when its percentages are off, whatever its ranking', () => {
    expect(verdict(result({ predicted: 0.095, actual: 0.046 }), goal).details[0]).toBe('On 200 newer rows it never saw, it predicted 9.5%. 4.6% were returned (9). Its percentages are too high.');
    expect(verdict(result({ predicted: 0.02 }), goal).details[0]).toContain('too low');
    expect(verdict(result({}), goal).details[0]).not.toContain('too');
  });
  it('compares two rows in words, not with a score', () => {
    expect(verdict(result({}), goal).details[1]).toBe('Shown two rows, one returned and one not, it gives the first a higher chance 80 times in 100. Size alone: 65. A coin flip: 50.');
  });
  it('says whether several models earned their place', () => {
    const tried = [{ name: 'LinearModel', loss: 0.2, share: 0.6 }, { name: 'XGBoost', loss: 0.2, share: 0.3 }, { name: 'LightGBMXT', loss: 0.2, share: 0.1 }, { name: 'RandomForest', loss: 0.3, share: 0 }];
    const said = (chosen: 'auto' | 'linear') => verdict({ ...result({}), tried, chosen }, goal).details[2];
    expect(said('linear')).toBe('AutoGluon trained 4 models, but its mix was not clearly better than the simple model. The simple one is used: it is easier to explain.');
    expect(said('auto')).toBe('AutoGluon trained 4 models. Its mix (60% simple model, 40% boosted trees) was clearly better than the simple model, so it is used.');
  });
  it('by an age: reports the rows about that old, and what no test here can show', () => {
    const near = { rows: 400, yes: 14, predicted: 0.036, actual: 0.035, groups: [] };
    const v = verdict({ ...result({}), near }, { ...goal, what: 'orders', months: 12, assumes: 'It assumes nothing changes.' });
    expect(v.details[0]).toBe('On 400 orders about 12 months old, from months it never saw, it predicted 3.6%. 3.5% were returned (14).');
    expect(v.details[1]).toContain('Shown two orders of the same age');
    expect(v.details.at(-1)).toBe('It assumes nothing changes.');
  });
  it('has no percentages for a number', () => {
    const v = verdict({ ...result({}), model: { loss: 12.34, predicted: 100 }, single: { loss: 20, predicted: 100, beaten: true, input: 'size' } }, { task: 'number', outcome: 'price', label: 'price' });
    expect(v.details).toEqual(['On 200 newer rows it never saw, it was off by 12.34 on average. size alone was off by 20, and the average for every row by 0.3.']);
  });
});
