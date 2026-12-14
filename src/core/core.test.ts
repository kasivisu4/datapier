import { describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from './brief';
import { withHistory, type DocHistory } from './edit';
import { emptyLayout } from './layout';
import { pickQuestions, nextStep } from './questions';
import { guardAst, preCheck } from './sqlGuard';
import { classifyEndpoint, describeForModel, withoutValues } from './privacy';
import type { BriefField, DatasetProfile } from './types';

const field = (id: string, over: Partial<BriefField> = {}): BriefField => ({
  id, label: id, kind: 'definition', value: 'a', status: 'open', affectsNumbers: true,
  options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], ...over,
});

describe('Brief', () => {
  it('drafts fields as assumed, or open when there is no value', () => {
    const b = reduceBrief(emptyBrief(), { type: 'draft', fields: [field('x'), field('y', { value: null })] });
    expect(b.fields.x.status).toBe('assumed');
    expect(b.fields.y.status).toBe('open');
  });

  it('only a user action confirms', () => {
    let b = reduceBrief(emptyBrief(), { type: 'draft', fields: [field('x')] });
    b = reduceBrief(b, { type: 'set', id: 'x', value: 'b', by: 'model' });
    expect(b.fields.x.status).toBe('assumed');
    b = reduceBrief(b, { type: 'set', id: 'x', value: 'a', by: 'user', fingerprint: 'f1' });
    expect(b.fields.x.status).toBe('confirmed');
  });

  it('refuses values that are not one of the options', () => {
    const b = reduceBrief(emptyBrief(), { type: 'draft', fields: [field('x')] });
    expect(reduceBrief(b, { type: 'set', id: 'x', value: 'zzz', by: 'user' })).toBe(b);
  });

  it('sends confirmed fields back to assumed when the data changes', () => {
    let b = reduceBrief(emptyBrief(), { type: 'draft', fields: [field('x'), field('y')] });
    b = reduceBrief(b, { type: 'confirm', id: 'x', by: 'user', fingerprint: 'v1' });
    b = reduceBrief(b, { type: 'dataChanged', fingerprint: 'v2' });
    expect(b.fields.x.status).toBe('assumed');
    expect(b.fields.x.note).toMatch(/data changed/i);
    expect(b.fields.y.status).toBe('assumed');
  });

  it('keeps confirmations when the data is unchanged', () => {
    let b = reduceBrief(emptyBrief(), { type: 'draft', fields: [field('x')] });
    b = reduceBrief(b, { type: 'confirm', id: 'x', by: 'user', fingerprint: 'v1' });
    expect(reduceBrief(b, { type: 'dataChanged', fingerprint: 'v1' }).fields.x.status).toBe('confirmed');
  });

  it('undoes edits but not impact updates', () => {
    let h: DocHistory = { present: { brief: reduceBrief(emptyBrief(), { type: 'draft', fields: [field('x')] }), layout: emptyLayout() }, past: [] };
    h = withHistory(h, [{ on: 'brief', action: { type: 'set', id: 'x', value: 'b', by: 'user' } }], () => []);
    h = withHistory(h, [{ on: 'brief', action: { type: 'impact', id: 'x', impact: { metric: 'm', unit: '%', values: {}, spread: 1 } } }], () => []);
    expect(h.past).toHaveLength(1);
    h = withHistory(h, 'undo', () => []);
    expect(h.present.brief.fields.x.value).toBe('a');
  });
});

describe('Questions', () => {
  const impact = (spread: number) => ({ metric: 'm', unit: '%' as const, values: {}, spread });
  const brief = reduceBrief(emptyBrief(), {
    type: 'draft',
    fields: [
      field('small', { impact: impact(0.1) }),
      field('big', { impact: impact(3) }),
      field('none', { impact: impact(0) }),
      field('mid', { impact: impact(1) }),
      field('label', { affectsNumbers: false }),
      field('single', { options: [{ id: 'a', label: 'A' }] }),
    ],
  });

  it('Hybrid asks at most 3, biggest impact first, skipping no-impact fields', () => {
    expect(pickQuestions(brief, 'hybrid').map((f) => f.id)).toEqual(['big', 'mid', 'small']);
  });
  it('Auto asks nothing', () => expect(pickQuestions(brief, 'auto')).toEqual([]));
  it('Grill asks about every unsettled field with a choice', () => {
    expect(pickQuestions(brief, 'grill').map((f) => f.id).sort()).toEqual(['big', 'label', 'mid', 'none', 'small']);
  });
  it('never asks about confirmed or skipped fields', () => {
    const b = reduceBrief(brief, { type: 'confirm', id: 'big', by: 'user', fingerprint: 'f' });
    expect(pickQuestions(b, 'hybrid', new Set(['mid'])).map((f) => f.id)).toEqual(['small']);
  });
  it('fixed rules pick the next step', () => {
    const s = { loaded: true, profiled: true, drafted: true, pendingQuestions: 2, built: false, checked: false };
    expect(nextStep(s)).toBe('ask');
    expect(nextStep({ ...s, pendingQuestions: 0 })).toBe('build');
    expect(nextStep({ ...s, pendingQuestions: 0, built: true, checked: true })).toBe('explore');
  });
});

describe('SQL guard', () => {
  const select = (from: object) => ({ error: false, statements: [{ node: { type: 'SELECT_NODE', from_table: from, cte_map: { map: [] } } }] });

  it('allows loaded tables', () => {
    expect(guardAst(select({ type: 'BASE_TABLE', table_name: 'loans', schema_name: '', catalog_name: '' }), ['loans'])).toEqual({ ok: true });
  });
  it('refuses other tables, schemas and table functions', () => {
    expect(guardAst(select({ type: 'BASE_TABLE', table_name: 'secrets' }), ['loans']).ok).toBe(false);
    expect(guardAst(select({ type: 'BASE_TABLE', table_name: 'loans', schema_name: 'information_schema' }), ['loans']).ok).toBe(false);
    expect(guardAst(select({ type: 'TABLE_FUNCTION', function: { function_name: 'read_csv' } }), ['loans']).ok).toBe(false);
  });
  it('allows CTE names', () => {
    const ast = { error: false, statements: [{ node: { type: 'SELECT_NODE', cte_map: { map: [{ key: 'by_month', value: {} }] }, from_table: { type: 'BASE_TABLE', table_name: 'by_month' } } }] };
    expect(guardAst(ast, ['loans']).ok).toBe(true);
  });
  it('refuses anything DuckDB would not serialise (non-SELECT)', () => {
    expect(guardAst({ error: true, error_message: 'Only SELECT statements can be serialized' }, ['loans']).ok).toBe(false);
  });
  it('pre-check catches writes, URLs and multiple statements', () => {
    expect(preCheck('DELETE FROM loans').ok).toBe(false);
    expect(preCheck("SELECT * FROM 'https://x.com/a.csv'").ok).toBe(false);
    expect(preCheck('SELECT 1; SELECT 2').ok).toBe(false);
    expect(preCheck('-- note\nSELECT * FROM loans;').ok).toBe(true);
  });
});

describe('Privacy', () => {
  it('classifies endpoints', () => {
    expect(classifyEndpoint('http://localhost:1234/v1')).toBe('local');
    expect(classifyEndpoint('http://192.168.1.20:11434/v1')).toBe('local');
    expect(classifyEndpoint('https://api.example.com/v1')).toBe('cloud');
  });
  it('cloud models see names and types only unless opted in', () => {
    const p: DatasetProfile = { table: 'raw', fileName: 'f', rows: 10, fingerprint: '', columns: [{ name: 'state', type: 'VARCHAR', nullPct: 0, distinct: 2, top: [{ value: 'CA', n: 5 }] }] };
    expect(describeForModel(p, { trust: 'cloud', shareValues: false })).not.toContain('CA');
    expect(describeForModel(p, { trust: 'cloud', shareValues: true })).toContain('CA');
    expect(describeForModel(p, { trust: 'local', shareValues: false })).toContain('CA');
  });
  it('errors keep what the caller wrote and lose what the data says', () => {
    const args = { tile: 'by_state', keep: ['Zebra'] };
    expect(withoutValues('"state" has none of Zebra. Its values include: CA, NY.', { column: 'state', ...args })).toBe('"state" has none of Zebra. Its values include others, which you may not see.');
    expect(withoutValues("Could not convert string 'CA' to INT32", args)).toBe('Could not convert string … to INT32');
    expect(withoutValues('A line at 900 would sit far outside (12.5 to 48).', { value: 900 })).toBe('A line at 900 would sit far outside (… to …).');
  });
});
