import { describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from '../core/brief';
import type { DatasetProfile } from '../core/types';
import type { Measure } from '../core/pack';
import { semanticTypes } from '../core/semantic';
import { applyPatch, categoryPatch, fitScales, type ChartPatch, type ChartSpec } from '../core/chartSpec';
import { genericPack } from '../domain/generic';
import { autoTitle, compile, compileQuery } from './compile';

const profile: DatasetProfile = {
  table: 'raw', fileName: 'models.csv', rows: 2700, fingerprint: 'm',
  columns: [
    { name: 'Model', type: 'VARCHAR', nullPct: 0, distinct: 2700 },
    { name: 'Publication date', type: 'DATE', nullPct: 0, distinct: 2000 },
    { name: 'Citations', type: 'DOUBLE', nullPct: 0, distinct: 900 },
    { name: 'Domain', type: 'VARCHAR', nullPct: 0, distinct: 151 },
    { name: 'Open weights', type: 'VARCHAR', nullPct: 0, distinct: 2 },
  ],
};
const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(profile) });
const measures: Measure[] = genericPack.measures(brief);
const ctx = { brief, measures, fields: semanticTypes(profile, genericPack.derivedColumns), view: 'data' };
const ok = (spec: ChartSpec) => {
  const out = compile(spec, ctx);
  if (!out.ok) throw new Error(out.error);
  return out;
};
const error = (spec: ChartSpec) => {
  const out = compile(spec, ctx);
  if (out.ok) throw new Error('expected an error');
  return out;
};

describe('Semantic types', () => {
  it('reads what each column is from the profile', () => {
    expect(Object.fromEntries(Object.entries(ctx.fields).map(([k, v]) => [k, v.type]))).toEqual({
      Model: 'id', 'Publication date': 'time', Citations: 'number', Domain: 'category', 'Open weights': 'flag', period_month: 'time',
    });
  });
});

describe('The compiler', () => {
  it('turns "average citations by domain" into upright bars, and sideways when the category is on y', () => {
    expect(ok({ mark: 'bar', x: { field: 'Domain' }, y: { field: 'Citations', aggregate: 'mean' } }).shape)
      .toEqual({ type: 'bar-by-category', x: 'Domain', y: 'avg("Citations")', yLabel: 'Average Citations', named: 'Domain', overall: { sql: 'avg("Citations")', view: '"data"' } });
    expect(ok({ mark: 'bar', y: { field: 'Domain' }, x: { measure: 'rows' } }).shape)
      .toEqual({ type: 'ranked-bars', y: 'Domain', x: 'count(*)', xLabel: 'Rows', count: true, named: 'Domain', overall: { sql: 'avg(v)', view: '(SELECT count(*) AS v FROM "data" WHERE "Domain" IS NOT NULL GROUP BY "Domain")', per: 'Domain' } });
  });

  it('follows the Brief through roles, and lists the role among what the chart uses', () => {
    const out = ok({ mark: 'bar', x: { role: 'category' }, y: { measure: 'average' } });
    expect(out.shape).toMatchObject({ x: brief.fields.category.value });
    expect(out.uses).toEqual(['category', 'measure']);
  });

  it('groups dates by a time unit', () => {
    expect(ok({ mark: 'line', x: { field: 'Publication date', time: 'year' }, y: { measure: 'rows' } }).shape)
      .toMatchObject({ type: 'line-over-time', x: { sql: `date_trunc('year', "Publication date")` } });
  });

  it('says how to fix a chart that does not fit the data', () => {
    expect(error({ mark: 'histogram', x: { field: 'Domain' } }).error).toContain('Use mark "bar"');
    expect(error({ mark: 'line', x: { field: 'Domain' }, y: { measure: 'rows' } }).error).toContain('needs a date on x');
    expect(error({ mark: 'bar', x: { field: 'Domain' }, y: { field: 'Domain', aggregate: 'mean' } }).error).toContain("can't be averaged");
    expect(error({ mark: 'bar', x: { field: 'Domain' }, y: { field: 'Citations' } }).error).toMatch(/to group by, and a number.*use y: \{"field":"Citations","aggregate":"mean"\}/);
    expect(error({ mark: 'line', x: { field: 'Domain', time: 'month' }, y: { measure: 'rows' } }).error).toContain("isn't a date");
  });

  it('names what is missing, so the chart can say so and keep the change', () => {
    expect(error({ mark: 'bar', x: { field: 'Country' }, y: { measure: 'rows' } })).toMatchObject({ missing: 'Country' });
    expect(error({ mark: 'bar', x: { field: 'Domain' }, y: { measure: 'revenue' } })).toMatchObject({ missing: 'revenue' });
  });

  it('reads order and limit off the category channel', () => {
    const base: ChartSpec = { mark: 'bar', x: { field: 'Domain' }, y: { measure: 'rows' } };
    const spec = applyPatch(base, categoryPatch(base, { top: 10, sort: 'value' })!);
    expect(ok(spec).look).toEqual({ topN: 10, sort: 'value' });
  });
});

describe('Patches', () => {
  it('replace a whole channel, remove one with null, and merge look key by key', () => {
    const base: ChartSpec = { mark: 'bar', x: { role: 'category' }, y: { measure: 'rows' }, look: { labels: 'hide' }, scales: { value: { type: 'log', max: 9 } } };
    const out = applyPatch(base, { y: { field: 'Citations', aggregate: 'mean' }, look: { width: 100 }, scales: { value: { max: null, min: 2 } }, title: 'Mine' });
    expect(out).toEqual({ mark: 'bar', x: { role: 'category' }, y: { field: 'Citations', aggregate: 'mean' }, look: { labels: 'hide', width: 100 }, scales: { value: { type: 'log', min: 2 } }, title: 'Mine' });
    expect(applyPatch(base, { x: null }).x).toBeUndefined();
  });
});

describe('Scales', () => {
  const bars: ChartSpec = { mark: 'bar', x: { role: 'category' }, y: { measure: 'rows' } };
  const error = (s: ChartSpec) => { const r = compile(s, ctx); return r.ok ? '' : r.error; };
  it('refuse what would mislead or means nothing, and say what to do instead', () => {
    expect(error({ ...bars, scales: { value: { min: 5 } } })).toMatch(/Bars always start at zero.*point/);
    expect(error({ ...bars, scales: { value: { zero: false } } })).toMatch(/Bars always start at zero/);
    expect(error({ ...bars, mark: 'point', scales: { value: { min: 5, max: 5 } } })).toMatch(/min must be below max/);
    expect(error({ ...bars, scales: { rows: { type: 'log' } } })).toMatch(/Only a histogram/);
    expect(error({ ...bars, scales: { color: { scheme: 'blues' } } })).toMatch(/needs something on color/);
    expect(error({ ...bars, color: { field: 'Open weights' }, scales: { color: { scheme: 'blues' } } })).toMatch(/for coloring by a number/);
    expect(error({ ...bars, color: { field: 'Citations', aggregate: 'mean' }, scales: { color: { scheme: 'set2' } } })).toMatch(/is for groups/);
    expect(error({ ...bars, mark: 'point', scales: { value: { min: 5, type: 'sqrt' } } })).toBe('');
  });
  it('lose only the settings a change leaves without a meaning', () => {
    const dots: ChartSpec = { ...bars, mark: 'point', color: { field: 'Open weights' }, scales: { value: { type: 'log', min: 5, max: 9 }, color: { scheme: 'set2' } } };
    const after = (p: ChartPatch) => applyPatch(dots, fitScales(dots, p)).scales;
    expect(after({ title: 'Same' })).toEqual(dots.scales);
    expect(after({ y: { measure: 'rows', label: 'Papers' } })).toEqual(dots.scales);
    expect(after({ y: { field: 'Citations', aggregate: 'mean' } })).toEqual({ value: { type: 'log' }, color: { scheme: 'set2' } });
    expect(after({ y: { field: 'Citations', aggregate: 'mean' }, scales: { value: { min: 2 } } })).toEqual({ value: { type: 'log', min: 2 }, color: { scheme: 'set2' } });
    expect(after({ mark: 'bar' })).toEqual({ value: { type: 'log', max: 9 }, color: { scheme: 'set2' } });
    expect(after({ color: null })).toEqual({ value: { type: 'log', min: 5, max: 9 } });
    expect(after({ color: { field: 'Citations', aggregate: 'mean' } })).toEqual({ value: { type: 'log', min: 5, max: 9 } });
    // Turned on its side, it measures the same thing.
    expect(after({ x: { measure: 'rows' }, y: { role: 'category' } })).toEqual(dots.scales);
  });
  it('color bars and dots by a number, one value for each, and nothing else', () => {
    const color = { field: 'Citations', aggregate: 'mean' as const };
    expect(ok({ ...bars, color }).shape).toMatchObject({ shade: 'avg("Citations")', colorLabel: 'Average Citations' });
    expect(ok({ ...bars, color }).shape.color).toBeUndefined();
    expect(error({ mark: 'histogram', x: { field: 'Citations' }, color })).toMatch(/Only bars and dots/);
    expect(autoTitle({ ...bars, color }, ctx)).toMatch(/, colored by Average Citations$/);
  });
});

describe('Color groups', () => {
  it('splits bars by a category of up to 8 values', () => {
    expect(ok({ mark: 'bar', x: { field: 'Domain' }, y: { measure: 'rows' }, color: { field: 'Open weights' } }).shape)
      .toMatchObject({ color: 'Open weights', colorLabel: 'Open weights' });
  });
  it('refuses more groups than the palette has, and says what to do', () => {
    expect(error({ mark: 'bar', x: { field: 'Open weights' }, y: { measure: 'rows' }, color: { field: 'Domain' } }).error).toContain('at most 8 groups');
  });
});

describe('Number and table queries', () => {
  it('a number is one value over the view', () => {
    const q = compileQuery({ mark: 'number', y: { measure: 'total' } }, ctx, 'data');
    expect(q).toMatchObject({ ok: true, sql: 'SELECT sum("Citations") AS "Total Citations" FROM "data"' });
  });
  it('a table groups by its categories, largest first, limited by top', () => {
    const q = compileQuery({ mark: 'table', y: { field: 'Domain', top: 5 }, x: { field: 'Citations', aggregate: 'mean' } }, ctx, 'data');
    expect(q).toMatchObject({ ok: true, sql: 'SELECT "Domain" AS "Domain", avg("Citations") AS "Average Citations" FROM "data" GROUP BY ALL ORDER BY 2 DESC LIMIT 5' });
  });
  it('a number refuses categories', () => {
    expect(compileQuery({ mark: 'number', x: { field: 'Domain' }, y: { measure: 'rows' } }, ctx, 'data')).toMatchObject({ ok: false });
  });
});

describe('Helping the model fix a spec', () => {
  it('names the aggregate to add, and a measure that already is that number', () => {
    const e = error({ mark: 'bar', x: { field: 'Domain' }, y: { field: 'Citations' } }).error;
    expect(e).toContain('use y: {"field":"Citations","aggregate":"mean"}');
    expect(e).toContain('{"measure":"total"}');
  });
  it('writes a title that says what a changed chart shows', () => {
    expect(autoTitle({ mark: 'bar', x: { role: 'category' }, y: { field: 'Citations', aggregate: 'mean' } }, ctx)).toBe('Average Citations by Open weights');
    expect(autoTitle({ mark: 'line', x: { field: 'Publication date', time: 'year' }, y: { measure: 'rows' } }, ctx)).toBe('Rows by Publication date (year)');
    expect(autoTitle({ mark: 'histogram', x: { field: 'Citations' } }, ctx)).toBe('Distribution of Citations');
  });
});

describe('Close values', () => {
  it('a dot plot puts categories down the left, dots on a zoomed axis, compared with the overall value', () => {
    expect(ok({ mark: 'point', x: { field: 'Domain' }, y: { field: 'Citations', aggregate: 'mean' } }).shape).toEqual({
      type: 'dot-plot', y: 'Domain', named: 'Domain', x: 'avg("Citations")', xLabel: 'Average Citations',
      overall: { sql: 'avg("Citations")', view: '"data"' },
    });
  });
  it('relative shows each value as the difference from the overall value, around a zero line', () => {
    const out = ok({ mark: 'bar', y: { field: 'Domain' }, x: { field: 'Citations', aggregate: 'mean', relative: 'average' } });
    expect(out.shape).toMatchObject({
      type: 'ranked-bars', x: '(avg("Citations")) - (SELECT avg("Citations") FROM "data")', xLabel: 'Average Citations vs overall', overall: { relative: true },
    });
  });
  it('relative compares a sum or count with the average per category, not with the total', () => {
    const per = (v: string) => `(SELECT ${v} AS v FROM "data" WHERE "Domain" IS NOT NULL GROUP BY "Domain")`;
    const sum = ok({ mark: 'point', y: { field: 'Domain' }, x: { measure: 'total', relative: 'average' } }).shape;
    expect(sum).toMatchObject({
      type: 'dot-plot', x: `(sum("Citations")) - (SELECT avg(v) FROM ${per('sum("Citations")')})`, xLabel: 'Total Citations vs average',
      overall: { sql: 'avg(v)', view: per('sum("Citations")'), relative: true, per: 'Domain' },
    });
    expect(ok({ mark: 'bar', x: { field: 'Domain' }, y: { field: 'Citations', aggregate: 'sum', relative: 'average' } }).shape.overall).toEqual(sum.overall);
    expect(ok({ mark: 'bar', y: { field: 'Domain' }, x: { measure: 'rows', relative: 'average' } }).shape.overall?.view).toBe(per('count(*)'));
    // An average measure still compares with the overall average, and a plain sum has the same average, not its total.
    expect(ok({ mark: 'bar', y: { field: 'Domain' }, x: { measure: 'average', relative: 'average' } }).shape.overall).toEqual({ sql: 'avg("Citations")', view: '"data"', relative: true });
    expect(ok({ mark: 'point', y: { field: 'Domain' }, x: { measure: 'total' } }).shape.overall).toEqual({ sql: 'avg(v)', view: per('sum("Citations")'), per: 'Domain' });
    // Colors stack on a bar: its average is of whole bars, so color is left out.
    expect(ok({ mark: 'bar', y: { field: 'Domain' }, x: { measure: 'total' }, color: { field: 'Open weights' } }).shape.overall?.per).toBe('Domain');
  });
  it('refuses relative on a category, and dot plots over dates', () => {
    expect(error({ mark: 'point', x: { field: 'Domain', relative: 'average' }, y: { measure: 'rows' } }).error).toContain('only a number can be compared');
    expect(error({ mark: 'point', x: { field: 'Publication date' }, y: { measure: 'rows' } }).error).toContain('Use mark "line"');
  });
});

describe('Notes', () => {
  const bars: ChartSpec = { mark: 'bar', y: { field: 'Domain' }, x: { field: 'Citations', aggregate: 'mean' } };
  it('resolves highlights, callouts and lines; a line sits at a value or at the overall value', () => {
    const out = ok({ ...bars, notes: [
      { kind: 'highlight', top: 1, bottom: 1 },
      { kind: 'callout', category: 'Language', text: 'Most models' },
      { kind: 'line', value: 'overall', label: 'Average' },
      { kind: 'line', value: 5000, label: 'Target' },
    ] });
    expect(out.shape.notes).toEqual({
      highlight: { kind: 'highlight', top: 1, bottom: 1 },
      callouts: [{ category: 'Language', text: 'Most models' }],
      average: 'Average',
      lines: [{ sql: 'min(5000)', label: 'Target' }],
    });
  });
  it('refuses numbers written in note text: numbers come from the data', () => {
    expect(error({ ...bars, notes: [{ kind: 'callout', category: 'Language', text: 'Up 12%' }] }).error).toContain("can't contain numbers");
    expect(error({ ...bars, notes: [{ kind: 'line', value: 10, label: 'Goal 10' }] }).error).toContain("can't contain numbers");
  });
  it('keeps highlights and callouts to charts of categories', () => {
    expect(error({ mark: 'line', x: { field: 'Publication date' }, y: { measure: 'rows' }, notes: [{ kind: 'highlight', top: 1 }] }).error).toContain('charts of categories');
    expect(ok({ mark: 'line', x: { field: 'Publication date' }, y: { measure: 'rows' }, notes: [{ kind: 'line', value: 'overall', label: 'Average' }] }).shape.notes?.average).toBe('Average');
  });
  it('on a chart of differences, a line keeps the measure\'s units: the overall value is the zero line', () => {
    const diff: ChartSpec = { ...bars, x: { field: 'Citations', aggregate: 'mean', relative: 'average' } };
    const out = ok({ ...diff, notes: [{ kind: 'line', value: 'overall', label: 'Average' }, { kind: 'line', value: 12, label: 'Goal' }] });
    expect(out.shape.overall).toEqual({ sql: 'avg("Citations")', view: '"data"', relative: true });
    expect(out.shape.notes?.lines).toEqual([
      { sql: 'min(12) - (SELECT avg("Citations") FROM "data")', label: 'Goal' },
    ]);
  });
});
