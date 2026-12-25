import { describe, expect, it } from 'vitest';
import type { ChartSpec } from './chartSpec';
import { filterColumn, setFilter, type Filter } from './filter';
import { MOST_COUNTED, pickPresets, presetCandidates, presetClick, presetCondition, presetOn, PRESETS, withActive, checkProposals, offeredPresets, presetId, presetOf, review, type Facts, type FilterPreset, type SavedPresets, type ScoredPreset } from './filterPresets';
import { genericPack } from '../domain/generic';
import { lendingPack } from '../domain/lending';
import { readFileSync } from 'node:fs';
import { reduceBrief } from './brief';
import { checkGroupings, groupingsFor, withGrouping, withoutGrouping } from './groupings';
import type { Grouping, Measure } from './pack';
import { semanticTypes } from './semantic';
import type { SuggestionContext } from './suggestedFilters';
import type { Brief, ColumnProfile, DatasetProfile } from './types';

const col = (name: string, type: string, distinct: number, more: Partial<ColumnProfile> = {}): ColumnProfile => ({ name, type, distinct, nullPct: 0, ...more });
const ranked = (...values: string[]) => ({ values: values.map((v, i) => ({ v, n: 1000 - i })) });
const context = (columns: ColumnProfile[], brief: Brief, measures: Measure[] = [], rows = 5000): SuggestionContext => ({ brief, columns, rows, measures, fields: semanticTypes({ rows, columns } as DatasetProfile, [], brief) });
const role = (label: string, value: string) => ({ kind: 'role', label, value });

const loanBrief = { order: ['when', 'state', 'status'], fields: { when: role('Issue date', 'issue_date'), state: role('State', 'addr_state'), status: role('Loan status', 'loan_status') } } as unknown as Brief;
const loans: SuggestionContext = { ...context([
  col('loan_id', 'VARCHAR', 5000), col('issue_date', 'DATE', 900, { min: '2023-01-01', max: '2025-10-12' }), col('loan_amount', 'BIGINT', 900),
  col('int_rate', 'DOUBLE', 700), col('grade', 'VARCHAR', 5), col('addr_state', 'VARCHAR', 9), col('loan_status', 'VARCHAR', 6),
], loanBrief, [{ id: 'loans', label: 'Loans', sql: 'count(*)' }] as unknown as Measure[]), groupings: lendingPack.groupings };
const loanFacts: Facts = {
  addr_state: ranked('CA', 'TX', 'NY', 'FL', 'IL', 'WA', 'NJ', 'OH', 'PA'),
  loan_status: ranked('Current', 'Fully Paid', 'Charged Off', 'Late (31-60 days)', 'Late (61-90 days)', 'Not late'),
  grade: ranked('B', 'C', 'A', 'D', 'E'),
  int_rate: { min: 5, max: 29, low: 9.873, high: 16.789 }, loan_amount: { min: 1000, max: 40000, low: 8000, high: 24000 },
};

const shopBrief = { order: [], fields: {} } as unknown as Brief;
const shop: SuggestionContext = { ...context([
  col('order_id', 'VARCHAR', 5000), col('ordered_on', 'DATE', 300, { min: '2024-02-01', max: '2024-12-30' }), col('plan', 'VARCHAR', 3),
  col('region', 'VARCHAR', 4), col('order_status', 'VARCHAR', 3), col('price', 'DOUBLE', 600),
], shopBrief), notAmounts: genericPack.notAmounts };
const shopFacts: Facts = {
  plan: ranked('Pro', 'Enterprise', 'Free'), region: ranked('North', 'South', 'CA', 'OR'), order_status: ranked('Shipped', 'Cancelled', 'Open'), price: { min: 0, max: 900, low: 12, high: 80.5 },
};

const many = (list: { id: string }[], n = 500) => new Map(list.map((p) => [p.id, n]));
const offer = (ctx: SuggestionContext, facts: Facts, more: Partial<SuggestionContext> = {}) => { const all = presetCandidates({ ...ctx, ...more }, facts); return pickPresets(all, many(all.slice(0, MOST_COUNTED)), ctx.rows); };
const named = (name: string) => { const p = presetCandidates(loans, loanFacts).find((x) => x.name === name); expect(p, name).toBeDefined(); return p!; };

describe('presets from the data', () => {
  it('offers several, each of two filters or more on different columns, the same every time', () => {
    for (const list of [offer(loans, loanFacts), offer(shop, shopFacts)]) {
      expect(list).toHaveLength(PRESETS);
      for (const p of list) expect(new Set(p.filters.map((f) => f.column)).size, p.name).toBeGreaterThanOrEqual(2);
      expect(new Set(list.map((p) => p.name)).size).toBe(list.length);
    }
    expect(offer(loans, loanFacts)).toEqual(offer(loans, loanFacts));
  });
  it('puts a group the spec names with a year, with the values that are there', () => {
    const p = named('East Coast 2025');
    expect(p.filters).toEqual([{ column: 'addr_state', keep: ['NY', 'FL', 'NJ'], label: 'East Coast' }, { column: 'issue_date', min: '2025-01-01' }]);
    expect(p.preview).toBe('State: NY, FL, NJ · Issue date: 2025');
    expect(offer(loans, loanFacts).map((x) => x.name)).toContain('East Coast 2025');
  });
  it('puts rows the spec says to look into with high amounts', () => {
    expect(named('Late loans, high int rate').filters).toEqual([
      { column: 'loan_status', keep: ['Late (31-60 days)', 'Late (61-90 days)'], label: 'Late' }, { column: 'int_rate', min: '16.8' },
    ]);
    // Long values leave room for the second filter; all of them are in the tooltip.
    expect(named('Late loans 2025').preview).toBe('Loan status: Late (31-60 days) +1 · Issue date: 2025');
    expect(named('Late loans 2025').detail).toContain('Late (31-60 days), Late (61-90 days)');
    expect(named('Charged-off loans 2025').filters[0].keep).toEqual(['Charged Off']);
  });
  it('has something the spec names in each, when the spec names anything', () => {
    const spec = /East Coast|West Coast|Midwest|South Central|loans/;
    for (const p of presetCandidates(loans, loanFacts)) { expect(p.name).toMatch(spec); expect(p.fallback).toBeUndefined(); }
  });
  it('says a column by its own name where the Brief only has general words', () => {
    const brief = { order: ['m'], fields: { m: role('Main measure', 'price') } } as unknown as Brief;
    const names = (own: boolean) => presetCandidates({ ...shop, brief: own ? { ...brief, fields: { m: { ...brief.fields.m, anyColumn: true } } } : brief }, shopFacts).map((p) => p.name).join();
    expect(names(false)).toContain('high main measure');
    expect(names(true)).toContain('high price');
    expect(names(true)).not.toContain('main measure');
  });
  it('uses only values the data has', () => {
    for (const [ctx, facts] of [[loans, loanFacts], [shop, shopFacts]] as const) for (const p of presetCandidates(ctx, facts)) for (const f of p.filters) {
      const has = facts[f.column];
      for (const v of f.keep ?? []) expect(has.values!.map((x) => x.v)).toContain(v);
      if (has?.max !== undefined && f.min) expect(Number(f.min)).toBeLessThanOrEqual(has.max);
    }
  });
  it('has none when there is nothing to combine', () => {
    expect(presetCandidates(shop, {})).toEqual([]);
    expect(presetCandidates({ ...shop, columns: [], fields: {} }, shopFacts)).toEqual([]);
  });
});

describe('which presets are offered', () => {
  it('leaves out one with no rows, with nearly all of them, or not counted', () => {
    const all = presetCandidates(loans, loanFacts), counts = many(all);
    counts.set(all[0].id, 0); counts.set(all[1].id, 4990); counts.delete(all[2].id);
    const ids = pickPresets(all, counts, 5000).map((p) => p.id);
    for (const p of all.slice(0, 3)) expect(ids).not.toContain(p.id);
    expect(pickPresets(all, new Map(), 5000)).toEqual([]);
  });
  it('keeps one in use, wherever it ranks', () => {
    const all = presetCandidates(loans, loanFacts), last = all.at(-1)!;
    const list = pickPresets(all, many(all), 5000);
    expect(withActive(list, all, (p) => p === last)).toEqual([...list, last]);
    // One of the list is on: others the same filters add up to stay out.
    expect(withActive(list, all, (p) => p === last || p === list[0])).toEqual(list);
    expect(withActive(list, all, () => false)).toEqual(list);
  });
  const points = (name: RegExp, more: Partial<SuggestionContext>) => Math.max(...presetCandidates({ ...shop, ...more }, shopFacts).filter((p) => name.test(p.name)).map((p) => p.points));
  it('raises what the charts show', () => {
    const charts = [{ mark: 'bar', x: { field: 'plan' }, y: { field: 'price', aggregate: 'mean' } }] as ChartSpec[];
    expect(points(/^Pro, /, { charts })).toBeGreaterThan(points(/^Pro, /, {}));
    expect(points(/^Shipped, last/, { charts })).toBe(points(/^Shipped, last/, {}));
  });
  it('raises what was asked, and offers a value a question names', () => {
    const asked = [{ text: 'How do enterprise customers do?' }];
    expect(offer(shop, shopFacts, { asked }).some((p) => p.name.startsWith('Enterprise'))).toBe(true);
    expect(presetCandidates(shop, shopFacts).some((p) => p.name.includes('Enterprise'))).toBe(false);
    expect(offer(loans, loanFacts, { asked: [{ text: 'show the west coast' }] })[0].name).toMatch(/^West Coast/);
  });
});

describe('a click on a preset', () => {
  /** What the dashboard's filters become, as filter.clear and filter.set would leave them. */
  const click = (p: FilterPreset, filters: Filter[], all: FilterPreset[] = [p]) => {
    const { clear, set } = presetClick(p, all, filters, loanBrief);
    return set.reduce<Filter[]>((list, { column, ...f }) => setFilter(list, { field: column, ...f }), filters.filter((f) => !clear.includes(filterColumn(f, loanBrief))));
  };
  const own: Filter = { field: 'grade', keep: ['A'] };
  it('sets all its filters, and a second one takes off just those', () => {
    const p = named('East Coast 2025');
    const on = click(p, [own]);
    expect(on.map((f) => filterColumn(f, loanBrief))).toEqual(['grade', 'addr_state', 'issue_date']);
    expect([presetOn(p, [own], loanBrief), presetOn(p, on, loanBrief)]).toEqual([false, true]);
    expect(click(p, on)).toEqual([own]);
  });
  it('knows its filters by role, in any order and as saved numbers', () => {
    const p = named('East Coast 2025');
    expect(presetOn(p, [{ role: 'when', min: '2025-01-01' }, { role: 'state', keep: ['NJ', 'NY', 'FL'] }], loanBrief)).toBe(true);
    expect(presetOn({ filters: [{ column: 'int_rate', min: '16.8' }] }, [{ field: 'int_rate', min: 16.8 }], loanBrief)).toBe(true);
  });
  it('is no longer on once one of its filters is changed or removed by hand', () => {
    const p = named('East Coast 2025'), on = click(p, []);
    expect(presetOn(p, setFilter(on, { field: 'addr_state', keep: ['NY'] }), loanBrief)).toBe(false);
    expect(presetOn(p, on.slice(1), loanBrief)).toBe(false);
    expect(presetOn(p, setFilter(on, { field: 'issue_date', min: '2025-01-01', max: '2025-06-30' }), loanBrief)).toBe(false);
  });
  it('swaps with another preset that is on, leaving filters set by hand', () => {
    const a = named('East Coast 2025'), b = named('Charged-off loans, high int rate');
    const after = click(b, click(a, [own], [a, b]), [a, b]);
    expect(after.map((f) => filterColumn(f, loanBrief))).toEqual(['grade', 'loan_status', 'int_rate']);
  });
  it('is counted with the condition its filters make', () => {
    expect(presetCondition(named('East Coast 2025'), loans)).toMatch(/IN \('NY', 'FL', 'NJ'\)\) AND \(.*2025-01-01/);
  });
});

describe('the Brief shapes presets', () => {
  const withDefault = (status: 'open' | 'assumed' | 'confirmed') => {
    const def = { id: 'default_def', kind: 'definition', label: 'What counts as a default', value: 'chargeoff', status, options: [{ id: 'chargeoff', label: 'Charged off only' }] };
    const brief = { order: [...loanBrief.order, 'default_def'], fields: { ...loanBrief.fields, status: { ...loanBrief.fields.status }, default_def: def } } as unknown as Brief;
    const profile = { rows: loans.rows, columns: loans.columns } as DatasetProfile;
    return { ...loans, brief, definitions: lendingPack.slices!(brief), derived: lendingPack.derivedColumns, fields: semanticTypes(profile, lendingPack.derivedColumns, brief) };
  };
  const names = (ctx: SuggestionContext) => presetCandidates(ctx, loanFacts).map((p) => p.name);
  it('uses a confirmed definition instead of a group of the same values, with the view’s own column', () => {
    const ctx = withDefault('confirmed'), all = presetCandidates(ctx, loanFacts);
    const p = all.find((x) => x.name === 'Defaulted loans, high int rate')!;
    expect(p.filters[0]).toEqual({ column: 'is_default', keep: ['1'], label: 'Defaulted' });
    expect(p.preview).toContain('Defaulted: Charged off only');
    expect(names(ctx).join()).not.toContain('Charged-off loans');
    expect(names(ctx).join()).toContain('Late loans');
    expect(all[0].name).toContain('efaulted loans');
    expect(presetCondition(p, ctx)).toContain('"is_default" IN');
  });
  it('lets an assumed one in below the spec’s groups, and an open one not at all', () => {
    const best = (ctx: SuggestionContext, word: string) => Math.max(...presetCandidates(ctx, loanFacts).filter((p) => p.name.includes(word)).map((p) => p.points));
    const assumed = withDefault('assumed');
    expect(names(assumed).join()).toContain('Charged-off loans');
    expect(best(assumed, 'efaulted loans')).toBeLessThan(best(assumed, 'harged-off loans'));
    expect(names(withDefault('open')).join()).not.toContain('efaulted');
  });
  it('calls columns what the Brief calls them', () => {
    const brief = { ...loanBrief, order: [...loanBrief.order, 'r'], fields: { ...loanBrief.fields, r: role('Interest rate', 'int_rate') } } as unknown as Brief;
    const p = presetCandidates({ ...loans, brief }, loanFacts).find((x) => x.name === 'Late loans, high interest rate')!;
    expect(p.preview).toContain('Interest rate: 16.8 or more');
  });
  it('takes a definition from a model only as the Brief has it', () => {
    const ask = (keep: string[]) => checkProposals([{ name: 'Bad loans out west', filters: [{ column: 'is_default', keep }, { column: 'addr_state', keep: ['CA', 'WA'] }] }], withDefault('confirmed'), loanFacts);
    expect(ask(['1'])[0].filters[0]).toEqual({ column: 'is_default', keep: ['1'], label: 'Defaulted' });
    expect(ask(['0'])).toEqual([]);
  });
});

describe('a model’s proposals', () => {
  const check = (name: string, ...filters: object[]) => checkProposals([{ name, filters }], loans, loanFacts);
  const west = { column: 'addr_state', keep: ['CA', 'wa', 'OR'], min: null, max: null, range: null }, recent = { column: 'issue_date', keep: null, min: null, max: null, range: 'latest year' };
  it('become Filters with the data’s own values, dates and amounts', () => {
    expect(check('West Coast 2025', west, recent)[0]).toMatchObject({ name: 'West Coast 2025', filters: [{ column: 'addr_state', keep: ['CA', 'WA'] }, { column: 'issue_date', min: '2025-01-01' }] });
    expect(check('Pricey and big', { column: 'int_rate', range: 'high' }, { column: 'loan_amount', min: '20000' })[0].filters).toEqual([{ column: 'int_rate', min: '16.8' }, { column: 'loan_amount', min: '20000' }]);
  });
  it('are dropped when they don’t hold up', () => {
    const bad: [string, ...object[]][] = [
      ['One filter', west], ['No such column', west, { column: 'nope', keep: ['x'] }], ['No such value', recent, { column: 'grade', keep: ['Z'] }], ['Same column twice', west, west],
      ['Out of range', west, { column: 'int_rate', min: '99' }], ['Not a number', west, { column: 'int_rate', min: '1; DROP TABLE x' }], ['Not a date', west, { column: 'issue_date', min: 'last spring' }],
      ['Ends the wrong way round', west, { column: 'int_rate', min: '20', max: '10' }], ['An id', west, { column: 'loan_id', keep: ['L1'] }], ['Loans over 25%', west, { column: 'int_rate', range: 'high' }], ['', west, recent],
    ];
    for (const [name, ...filters] of bad) expect(check(name, ...filters), name).toEqual([]);
    for (const junk of [null, 'x', [null], [{ name: 'x' }], [{ name: 'x', filters: [null, null] }]]) expect(checkProposals(junk, loans, loanFacts)).toEqual([]);
  });
  it('come first when they have rows, and the rules fill the rest or do it all without a model', () => {
    const all = presetCandidates(loans, loanFacts), [good, empty] = [check('West Coast 2025', west, recent)[0], check('Pricey and big', { column: 'int_rate', range: 'high' }, { column: 'loan_amount', range: 'high' })[0]];
    const counts = many([...all, good, empty]);
    counts.set(empty.id, 3);
    const list = pickPresets(all, counts, 5000, [good, empty]);
    expect(list[0]).toBe(good);
    expect(list).toHaveLength(PRESETS);
    expect(list.some((p) => p.id === empty.id)).toBe(false);
    expect(new Set(list.map((p) => p.id)).size).toBe(PRESETS);
    expect(pickPresets(all, counts, 5000, [])).toEqual(pickPresets(all, counts, 5000));
  });
});

describe('a spec with groups', () => {
  const role = (id: string, value: string) => ({ kind: 'role', label: id, value });
  const brief = { order: ['town', 'step'], fields: { town: role('Town', 'stadt'), step: role('Step', 'schritt') } } as unknown as Brief;
  const columns = [col('stadt', 'VARCHAR', 5), col('schritt', 'VARCHAR', 3), col('bestellt_am', 'DATE', 300, { min: '2023-01-01', max: '2024-12-30' }), col('betrag', 'DOUBLE', 600)];
  const facts: Facts = { stadt: ranked('Berlin', 'München', 'Hamburg', 'Stuttgart', 'Kiel'), schritt: ranked('Bezahlt', 'Offen', 'Storniert'), betrag: { min: 0, max: 900, low: 12, high: 80 } };
  const groupings: Grouping[] = [
    { on: { role: 'town' }, name: 'Gebiet', groups: [{ name: 'Nord', values: ['hamburg', 'Kiel', 'Bremen'] }, { name: 'Süd', values: ['München', 'Stuttgart'] }], rest: ['Berlin'], covers: 0.8 },
    { on: { column: 'schritt' }, name: 'Offen', groups: [{ name: 'Problem', rows: 'Offene Fälle', match: '^(offen|storn)', watch: true }] },
  ];
  const german = { ...context(columns, brief), groupings };
  it('makes presets from them, of any field and in any language', () => {
    const all = presetCandidates(german, facts);
    expect(all.find((p) => p.name === 'Nord 2024')!.filters).toEqual([{ column: 'stadt', keep: ['Hamburg', 'Kiel'], label: 'Nord' }, { column: 'bestellt_am', min: '2024-01-01' }]);
    expect(all.find((p) => p.name === 'Offene Fälle, high betrag')!.filters[0].keep).toEqual(['Offen', 'Storniert']);
    expect(offer(german, facts).every((p) => /Nord|Süd|Offene/.test(p.name))).toBe(true);
  });
  it('makes them from groups saved in the Brief, before the pack’s with the same name', () => {
    const saved = { ...brief, groupings: [{ column: 'stadt', name: 'gebiet', groups: [{ name: 'Küste', values: ['Hamburg', 'Kiel'] }] }] };
    const names = presetCandidates({ ...german, brief: saved }, facts).map((p) => p.name).join();
    expect(names).toContain('Küste 2024');
    expect(names).not.toMatch(/Nord|Süd/);
  });
  it('doesn’t use a grouping on values it mostly doesn’t know', () => {
    const other = presetCandidates({ ...german, groupings: [groupings[0]] }, { ...facts, stadt: ranked('Kiel', 'Wien', 'Graz', 'Linz', 'Bern') });
    expect(other.length).toBeGreaterThan(0);
    expect(other.every((p) => p.fallback)).toBe(true);
  });
  it('lets a model name a group instead of its values, and only one there is', () => {
    const ask = (group: string) => checkProposals([{ name: 'Up north', filters: [{ column: 'stadt', group, keep: null }, { column: 'betrag', range: 'high' }] }], german, facts);
    expect(ask('nord')[0].filters[0]).toEqual({ column: 'stadt', keep: ['Hamburg', 'Kiel'], label: 'Nord' });
    expect(ask('West')).toEqual([]);
  });
});

describe('places outside the US', () => {
  const US = /Coast|Midwest|Mountain|South Central/;
  const places = (values: string[], pack = lendingPack) => presetCandidates({ ...loans, groupings: pack.groupings, columns: loans.columns.map((c) => (c.name === 'addr_state' ? { ...c, distinct: values.length } : c)) }, { ...loanFacts, addr_state: ranked(...values) }).map((p) => p.name).join();
  it('get no US regions, even in the pack that has them and with letters that look alike', () => {
    expect(places(['Bayern', 'Berlin', 'Hessen', 'Sachsen'])).not.toMatch(US);
    expect(places('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '))).not.toMatch(US);
    expect(places(['DE', 'IN', 'FR', 'CA', 'IT', 'ES'])).not.toMatch(US);
    expect(places(['CA', 'NY', 'FL'])).toMatch(US);
  });
  it('and nor does US data without a spec that says so', () => {
    expect(places(['CA', 'NY', 'FL', 'WA', 'TX'], genericPack)).not.toMatch(US);
  });
});

describe('without a spec or a model', () => {
  it('offers only the shape of the data: common values, the top quarter of a number, the latest period', () => {
    const all = presetCandidates(shop, shopFacts), names = all.map((p) => p.name);
    expect(all.every((p) => p.fallback)).toBe(true);
    expect(new Set(all.map((p) => p.idea))).toEqual(new Set(['group time', 'group amount', 'amount time']));
    expect(names).toEqual(expect.arrayContaining(['Pro, last 3 months', 'Shipped, high price', 'High price, last 3 months']));
    // "Cancelled" is a word like any other.
    expect(names.join()).not.toMatch(/Cancelled|Coast/);
  });
  it('is the same whatever the names and values are', () => {
    const to: Record<string, string> = { plan: 'tarif', region: 'bundesland', order_status: 'zustand', price: 'preis', ordered_on: 'datum', order_id: 'order_id' };
    const other = { ...shop, columns: shop.columns.map((c) => ({ ...c, name: to[c.name] })) };
    other.fields = semanticTypes({ rows: shop.rows, columns: other.columns } as DatasetProfile, [], shopBrief);
    const facts: Facts = { tarif: ranked('Gold', 'Silber', 'Bronze'), bundesland: ranked('Hessen', 'Bayern', 'Berlin', 'Bremen'), zustand: ranked('Neu', 'Spät', 'Zu'), preis: shopFacts.price };
    const back = Object.fromEntries(Object.entries(to).map(([a, b]) => [b, a]));
    const shape = (list: ScoredPreset[]) => list.map((p) => [p.idea, p.points, p.filters.map((f) => back[f.column] ?? f.column)]);
    expect(shape(presetCandidates(other, facts))).toEqual(shape(presetCandidates(shop, shopFacts)).map((x) => [x[0], x[1], x[2]]));
  });
  it('leaves out numbers the pack says aren’t amounts', () => {
    const columns = [...shop.columns, col('latitude', 'DOUBLE', 900)], ctx = { ...shop, columns, fields: semanticTypes({ rows: 5000, columns } as DatasetProfile, [], shopBrief) }, facts = { ...shopFacts, latitude: { min: 1, max: 9, low: 2, high: 7 } };
    expect(presetCandidates(ctx, facts).map((p) => p.name).join()).not.toMatch(/latitude/);
    expect(presetCandidates({ ...ctx, notAmounts: undefined }, facts).map((p) => p.name).join()).toMatch(/latitude/);
  });
  it('gives way to a model’s presets, and to its groups', () => {
    const all = presetCandidates(shop, shopFacts), [mine] = checkProposals([{ name: 'Big Pro orders', filters: [{ column: 'plan', keep: ['Pro'] }, { column: 'price', range: 'high' }] }], shop, shopFacts);
    expect(pickPresets(all, many([...all, mine]), 5000, [mine])).toEqual([mine]);
    // One without rows is no proposal.
    expect(pickPresets(all, many(all), 5000, [{ ...mine, id: 'none' }])).toHaveLength(PRESETS);
    const proposed = checkGroupings([{ column: 'region', name: 'Side', groups: [{ name: 'Inland', values: ['north', 'South'] }, { name: 'Sea', values: ['CA', 'OR'] }] }], shop, shopFacts);
    const list = offer({ ...shop, proposed }, shopFacts);
    expect(list.map((p) => p.name)).toContain('Inland, high price');
    expect(list.every((p) => !p.fallback)).toBe(true);
  });
  it('has no word of any field in the engine', () => {
    for (const file of ['filterPresets', 'groupings', 'suggestedFilters', 'presetCache']) {
      const code = readFileSync(new URL(`./${file}.ts`, import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
      expect(code, file).not.toMatch(/California|New York|Coast|Midwest|\bCA\b|PLACES|TROUBLE|charged|overdue|delinq|cancel|refund|churn|fraud|\blate\b|region|country/i);
    }
  });
});

describe('a model’s groupings', () => {
  const check = (...groups: object[]) => checkGroupings([{ column: 'region', name: 'Side', groups }], shop, shopFacts);
  const a = { name: 'Inland', values: ['north', 'South'] }, b = { name: 'Sea', values: ['CA'] };
  it('keep the data’s own values, each in one group', () => {
    expect(check(a, { name: 'Sea', values: ['CA', 'South', 'Atlantis'] })).toEqual([{ column: 'region', name: 'Side', groups: [{ name: 'Inland', values: ['North', 'South'] }, { name: 'Sea', values: ['CA'] }] }]);
  });
  it('are dropped when they don’t hold up, or the spec has groups for that column', () => {
    expect(check(a)).toEqual([]);
    expect(check({ name: 'x', values: ['North'] }, { name: 'y', values: ['South'] })).toEqual([]);
    expect(checkGroupings([{ column: 'price', name: 'Side', groups: [a, b] }, { column: 'nope', name: 'Side', groups: [a, b] }, null, 'x'], shop, shopFacts)).toEqual([]);
    expect(checkGroupings([{ column: 'addr_state', name: 'Sun', groups: [{ name: 'Sunny', values: ['CA', 'FL'] }, { name: 'Not', values: ['NY'] }] }], loans, loanFacts)).toEqual([]);
  });
  it('are part of the Brief once saved, and can be removed', () => {
    const [g] = check(a, b), saved = withGrouping([], g);
    expect(withGrouping(saved, { ...g, name: 'side' })).toHaveLength(1);
    const next = reduceBrief(shopBrief, { type: 'groupings', groupings: saved, by: 'user' });
    expect(groupingsFor({ ...shop, brief: next, proposed: [g] }, shopFacts).map((x) => x.from)).toEqual(['saved']);
    expect(presetCandidates({ ...shop, brief: next }, shopFacts).map((p) => p.name)).toContain('Inland, high price');
    expect(reduceBrief(next, { type: 'groupings', groupings: saved, by: 'user' })).toBe(next);
    expect(reduceBrief(next, { type: 'groupings', groupings: withoutGrouping(saved, g), by: 'user' })).not.toHaveProperty('groupings');
  });
});

describe('what a person settles', () => {
  const none: SavedPresets = { kept: [], removed: [] };
  const all = presetCandidates(loans, loanFacts), list = pickPresets(all, many(all), 5000), shown = (saved?: SavedPresets) => offeredPresets(saved, list, loans).map((p) => p.name);
  it('shows the generated ones until one is confirmed, then only those', () => {
    expect(shown()).toEqual(list.map((p) => p.name));
    const one = review.confirm(none, list[1]);
    expect(shown(one)).toEqual([list[1].name]);
    expect(review.confirm(one, list[1])).toBe(one);
    expect(shown(review.unconfirm(one, list[1].id))).toEqual(shown());
  });
  it('keeps a new name and changed filters, in the same place, and doesn’t suggest the old one again', () => {
    const two = review.confirm(review.confirm(none, list[0]), list[1]);
    const renamed = review.edit(two, list[0], { name: 'Mine', filters: list[0].filters });
    expect(shown(renamed)).toEqual(['Mine', list[1].name]);
    expect(renamed.removed).toEqual([]);
    const changed = review.edit(none, list[0], { name: 'Mine', filters: [{ column: 'grade', keep: ['A'] }, list[0].filters[1]] });
    expect(shown(changed)).toEqual(['Mine']);
    expect(pickPresets(all, many(all), 5000, [], changed.removed).some((p) => p.id === list[0].id)).toBe(false);
  });
  it('adds one, and keeps a removed one away, also when its amounts have moved a little', () => {
    expect(shown(review.edit(none, null, { name: 'New', filters: list[2].filters }))).toEqual(['New']);
    const gone = review.remove(none, list[0]);
    expect(shown(gone)).toEqual(list.slice(1).map((p) => p.name));
    expect(pickPresets(all, many(all), 5000, [], gone.removed)).toHaveLength(PRESETS);
    expect(offeredPresets(gone, [{ ...list[0], id: 'moved' }], loans)).toEqual([]);
    expect(shown(review.remove(review.confirm(none, list[0]), list[0]))).toEqual(shown(gone));
  });
  it('leaves out one whose column this data lacks', () => {
    expect(offeredPresets({ kept: [{ name: 'Old', filters: [{ column: 'gone', keep: ['x'] }, { column: 'grade', keep: ['A'] }] }], removed: [] }, list, loans)).toEqual([]);
  });
  it('says a saved one in the same words as a generated one, whatever the order of its filters', () => {
    const p = named('East Coast 2025');
    expect(presetOf(p, loans)).toMatchObject({ id: p.id, preview: p.preview });
    expect(presetId([...p.filters].reverse())).toBe(p.id);
  });
});
