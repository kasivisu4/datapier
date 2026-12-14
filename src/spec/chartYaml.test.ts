import { expect, it } from 'vitest';
import { applyPatch, type ChartSpec } from '../core/chartSpec';
import { chartYaml, problemIn, readChartYaml } from './chartYaml';

const spec: ChartSpec = {
  mark: 'point', title: 'Price: by region', x: { role: 'category', top: 10 }, y: { field: 'price', aggregate: 'mean' }, color: { field: 'channel' },
  scales: { value: { type: 'log', min: 2 }, color: { scheme: 'dark2' } }, look: { grid: false, at: { x: 0, y: 0, w: 6, h: 9 } }, filter: [{ field: 'price', min: 1 }],
};
const apply = (text: string) => { const r = readChartYaml(text, spec); if (!r.ok) throw new Error(r.problem.message); return applyPatch(spec, r.patch); };

it('reads back as the chart it was written from', () => {
  expect(apply(chartYaml(spec))).toEqual(spec);
  expect(chartYaml(spec)).not.toMatch(/at:|filter/);
});
it('takes away what the text leaves out, but not where the chart sits or its filters', () => {
  expect(apply('mark: bar\nx: { role: category }\ny: { measure: rows }')).toEqual({ mark: 'bar', title: spec.title, x: { role: 'category' }, y: { measure: 'rows' }, look: { at: spec.look!.at }, filter: spec.filter });
  expect(apply('mark: point\nscales:\n  value: { max: 9 }').scales).toEqual({ value: { max: 9 } });
  expect(apply('mark: point\nscales:\nlook:').scales).toBeUndefined();
});
it('says where a mistake is', () => {
  expect(readChartYaml('mark: bar\nx: { role: category', spec)).toMatchObject({ ok: false, problem: { line: 2 } });
  expect(readChartYaml('just words', spec).ok).toBe(false);
});
it('leaves the title to be written when the chart shows something else and the title was not changed', () => {
  const patch = (text: string) => { const r = readChartYaml(text, spec); return r.ok ? r.patch : {}; };
  const own = chartYaml(spec);
  expect(patch(own).title).toBe(spec.title);
  expect(patch(own.replace(/^title:.*$/m, '')).title).toBeNull();
  expect('title' in patch(own.replace('field: price', 'field: cost'))).toBe(false);
  expect(patch(own.replace('field: price', 'field: cost').replace(/^title:.*$/m, 'title: Cost')).title).toBe('Cost');
});
it('says which line a refused change is about', () => {
  expect(problemIn('mark: bar\nx: { field: Nowhere }', 'spec.x.field must be one of: a, b.')).toEqual({ message: 'x.field must be one of: a, b.', line: 2 });
  expect(problemIn('mark: bar', 'spec.y is missing.')).toEqual({ message: 'y is missing.' });
  expect(problemIn('mark: bar', 'Bars start at zero.').message).toBe('Bars start at zero.');
});
