import { describe, expect, it } from 'vitest';
import type { ProductMetadata } from './metadata';
import { changesSince, makeReview, missingResult, noteOf, nothingNew, preflightWords, publishWords, readSql, readSubmission, type ArtifactFrom } from './reviewArtifact';

const SHA = 'a'.repeat(64), OTHER = 'b'.repeat(64);
const doc = (change: (m: ProductMetadata) => void = () => {}): ProductMetadata => {
  const m: ProductMetadata = {
    v: 1, made: { format: 1, compiler: 1, pack: { id: 'generic', version: 1 } },
    datasets: [{ id: 'main', name: 'orders.csv', columns: [{ name: 'region', type: 'VARCHAR' }, { name: 'email', type: 'VARCHAR', personal: true }], pulled: { from: 'file', at: '2026-12-25T10:00:00.000Z' } }],
    brief: [{ id: 'category', value: 'region', confirmed: false, by: 'rule' }],
    layout: { tiles: [
      { id: 'c1', source: { kind: 'chart' }, patch: { title: 'Orders by region', mark: 'bar' }, takeaway: { text: 'The north leads.' }, datasetId: 'main' },
      { id: 'h1', source: { kind: 'heading', text: 'Regions' }, patch: {} }, { id: 't1', source: { kind: 'text', text: 'Closed in March.', style: 'plain' }, patch: {} },
    ] },
    questions: [{ id: 'q1', datasetId: 'main', question: 'How many?', title: 'Rows', explanation: '', chart: { mark: 'number', y: { measure: 'rows' } } }],
  };
  change(m);
  return m;
};
const from = (more: Partial<ArtifactFrom> = {}): ArtifactFrom => ({
  metadata: doc(), sha256: SHA, rows: 10, nullPct: {}, leftOut: [{ name: 'phone', personal: true }, { name: 'note' }], views: [{ id: 'data', sql: 'SELECT 1' }], assumed: [], checks: [], otherRows: new Set(), readAgain: new Set(),
  parts: [{ kind: 'chart', id: 'c1', title: 'Orders by region', sql: 'SELECT 2', works: true }, { kind: 'question', id: 'q1', title: 'How many?', sql: 'SELECT 3', works: true }],
  titleOf: (t) => t.patch.title ?? t.id, labelOf: (id) => `The ${id}`, ...more,
});
const results = (f: ArtifactFrom) => Object.fromEntries(makeReview(f).artifact.preflight.map((l) => [l.id, l.result]));
const line = (f: ArtifactFrom, id: string) => makeReview(f).artifact.preflight.find((l) => l.id === id)!;

describe('A review of a version', () => {
  it('lists the columns by name, in it and left out, with the ones that may say who someone is', () => {
    const { artifact } = makeReview(from({ nullPct: { region: 71.25 } }));
    expect(artifact.columns).toEqual([{ name: 'region', missing: 'warn' }, { name: 'email', personal: true, missing: 'pass' }]);
    expect(artifact.leftOut).toEqual([{ name: 'phone', personal: true }, { name: 'note' }]);
    expect(artifact.data).toEqual({ name: 'orders.csv', rows: 10, sha256: SHA, from: 'file', at: '2026-12-25T10:00:00.000Z' });
    // How much is missing is a statistic of the data: only the verdict is kept.
    expect(JSON.stringify(artifact)).not.toMatch(/71|VARCHAR|SELECT/);
  });
  it('keeps the SQL apart, as a list that is read back as it was', () => {
    expect(readSql(makeReview(from()).sql)).toEqual([{ kind: 'view', id: 'data', sql: 'SELECT 1' }, { kind: 'chart', id: 'c1', sql: 'SELECT 2' }, { kind: 'question', id: 'q1', sql: 'SELECT 3' }]);
    for (const bad of ['SELECT 1', '{}', '[{"kind":"chart","id":"c1"}]', '[{"kind":"chart","id":"c1","sql":"x","rows":[1]}]']) expect(() => readSql(bad)).toThrow(/can't be submitted/);
  });
  it('passes when there is nothing to look at', () => {
    expect(results(from())).toEqual({ definitions: 'pass', missing: 'pass', charts: 'pass', checks: 'pass', takeaways: 'pass' });
  });
  it('warns of assumed definitions and gaps, and fails what is empty, broken or failed', () => {
    const f = from({ assumed: ['The category'], nullPct: { region: 60, email: 100 }, checks: [{ label: 'No duplicates', status: 'failed' }, { label: 'Dates', status: 'passed' }] });
    f.parts[0].works = false; f.parts[0].sql = null;
    expect(results(f)).toEqual({ definitions: 'warn', missing: 'fail', charts: 'fail', checks: 'fail', takeaways: 'pass' });
    expect([line(f, 'missing').items, line(f, 'charts').items, line(f, 'checks').items]).toEqual([['region', 'email'], ['Orders by region'], ['No duplicates']]);
    expect(preflightWords(line(f, 'definitions'))).toBe('1 assumed definition');
    expect([0, 50, 50.1, 99.9, 100].map(missingResult)).toEqual(['pass', 'pass', 'warn', 'warn', 'fail']);
  });
  it('only warns when a check of the data is worth a look, and says so', () => {
    const f = from({ checks: [{ label: 'No negatives', status: 'warning' }, { label: 'Dates', status: 'passed' }] });
    expect(line(f, 'checks')).toMatchObject({ result: 'warn', items: ['No negatives'] });
    expect(preflightWords(line(f, 'checks'))).toBe('1 check of the data found something');
  });
  it('warns of words kept from the last version when the data is new, until someone reads them again', () => {
    const last = { version: 1, metadata: doc(), sha256: OTHER };
    expect(line(from({ last }), 'takeaways').items).toEqual(['Orders by region', 'Closed in March.']);
    expect(line(from({ last, readAgain: new Set(['t1', 'c1']) }), 'takeaways').result).toBe('pass');
    expect(line(from({ last, metadata: doc((m) => { m.layout.tiles[0].takeaway = { text: 'The south leads.' }; }) }), 'takeaways').items).toEqual(['Closed in March.']);
    expect(line(from({ last: { ...last, sha256: SHA } }), 'takeaways').result).toBe('pass');
    expect(line(from({ otherRows: new Set(['c1']) }), 'takeaways').items).toEqual(['Orders by region']);
  });
  it('says what changed since the last version, whatever order the database gives fields back in', () => {
    const before = doc(), same = { version: 1, metadata: before, sha256: SHA };
    expect(makeReview(from()).artifact.since).toBeUndefined();
    const turned = doc((m) => { const q = m.questions[0]; m.questions[0] = Object.fromEntries(Object.entries(q).reverse()) as never; m.questions[0].chart = { y: { measure: 'rows' }, mark: 'number' }; });
    expect(nothingNew(changesSince(same, from({ metadata: turned })))).toBe(true);
    const now = doc((m) => { m.datasets[0].columns = [{ name: 'region', type: 'VARCHAR' }, { name: 'day', type: 'DATE' }]; m.brief[0].value = 'day'; m.layout.tiles[0].patch.mark = 'line'; m.layout.tiles.pop(); m.questions = []; m.layout.filters = [{ field: 'region', keep: ['north'] }]; });
    expect(changesSince(same, from({ metadata: now, sha256: OTHER }))).toEqual({
      version: 1, newData: true, filters: true, columns: { added: ['day'], removed: ['email'] }, definitions: ['The category'],
      charts: { added: [], removed: [], changed: ['Orders by region'] }, words: { added: [], removed: ['Closed in March.'], changed: [] }, questions: { added: [], removed: ['How many?'], changed: [] },
    });
  });
  it('is refused with a draft it isn\'t of', () => {
    const made = makeReview(from());
    expect(readSubmission(made, doc(), SHA)).toEqual(made.artifact);
    expect(() => readSubmission(made, doc(), OTHER)).toThrow(/isn't of what is in the draft/);
    expect(() => readSubmission(made, doc((m) => { m.questions = []; }), SHA)).toThrow(/isn't of what is in the draft/);
    expect(() => readSubmission({ ...made, artifact: { ...made.artifact, top: ['north'] } }, doc(), SHA)).toThrow(/unknown field/);
  });
});

describe('What is said before publishing', () => {
  it('names the version, who gets it, the PII left out and the questions reviewed', () => {
    const { artifact } = makeReview(from());
    expect(publishWords({ version: 2, audience: 'to Sales', artifact, questions: 4 })).toBe('Publishing v2 to Sales · 1 PII column excluded · 4 reviewed Q&A specs');
    expect(publishWords({ version: 3, audience: 'to the public', artifact: { leftOut: [] }, questions: 1 })).toBe('Publishing v3 to the public · 0 PII columns excluded · 1 reviewed Q&A spec');
    expect(publishWords({ version: 1, audience: 'to Sales', artifact: {}, questions: 0 })).toContain('not recorded');
  });
  it('takes a note as it was written, without the space around it', () => {
    expect([noteOf(undefined), noteOf('  '), noteOf(' New. \n')]).toEqual([null, null, 'New.']);
    expect(() => noteOf('x'.repeat(2001))).toThrow(/2,000/);
  });
});
