// Promoting the sample loans: what is chosen is stored, what isn't leaves no trace, and what stays gives the same numbers.
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { packById } from '../domain';
import { reduceBrief } from '../core/brief';
import { layoutOfMetadata } from '../core/metadata';
import { resolveTiles } from '../core/layout';
import { semanticTypes } from '../core/semantic';
import { briefFrom, readCsvSql, writeCsvSql } from '../core/share';
import { openData } from './duckdb.fixture.mjs';
import { specOf } from './buildSpec';
import { compileQuery } from './compile';
import { firstChoice, notesSent, offerOf, promote, renew } from './promote';
import { madeWith } from './versions';

const pack = packById('lending');
let from, run;
const chart = (id, patch, more = {}) => ({ id, source: { kind: 'chart' }, patch, ...more });

beforeAll(async () => {
  const data = await openData(pack, 'loans');
  run = data.run;
  const brief = reduceBrief(data.ctx.brief, { type: 'groupings', by: 'user', groupings: [{ column: 'addr_state', name: 'Coasts', groups: [{ name: 'West', values: ['CA', 'SECRET_STATE'] }] }] });
  const stored = [
    chart('by_term_months', { mark: 'bar', y: { field: 'term_months' }, x: { measure: 'loans' }, title: 'Loans by term_months' }),
    chart('ca_only', { mark: 'number', y: { measure: 'loans' }, filter: [{ field: 'addr_state', keep: ['SECRET_STATE'] }], title: 'Loans in one state' }),
    { id: 'words', source: { kind: 'text', text: 'What to know.', style: 'plain' }, patch: {} },
    { id: 'note', source: { kind: 'text', text: 'SCRATCH', style: 'note' }, patch: {} },
    { id: 'sql', source: { kind: 'sql', sql: 'SELECT 1' }, patch: { title: 'Mine' } },
  ];
  const layout = {
    tiles: stored, header: { title: 'Old name', takeaway: { text: 'Loans grew.' } }, rail: ['addr_state', 'grade'], controls: [{ column: 'addr_state', as: 'picker' }, { column: 'grade', as: 'chips' }],
    presets: { kept: [{ name: 'One state', filters: [{ column: 'addr_state', keep: ['SECRET_STATE'] }] }, { name: 'Best', filters: [{ column: 'grade', keep: ['A'] }] }], removed: [{ id: 'addr_state:SECRET_STATE', name: 'x' }, { id: 'grade:B', name: 'B' }] },
  };
  from = {
    pack, profile: data.profile, doc: { brief, layout }, tiles: resolveTiles(layout, pack.charts(brief).map((c) => c.id)),
    questions: [
      { id: 'q1', question: 'Which grade is worst?', title: 'By grade', explanation: 'x', chart: { mark: 'bar', x: { role: 'grade' }, y: { measure: 'default_rate' } } },
      { id: 'q2', question: 'Which state?', title: 'By state', explanation: 'x', chart: { mark: 'bar', y: { role: 'state' }, x: { measure: 'loans' } } },
    ],
  };
});
afterAll(() => rmSync('promoted.csv', { force: true }));

const source = () => ({ made: madeWith(pack), name: 'loans.csv', columns: from.profile.columns.map(({ name, type }) => ({ name, type })), pulled: { from: 'file', at: '2026-12-25T10:00:00.000Z' } });
const without = (...gone) => { const f = firstChoice(offerOf(from)); return { title: 'Portfolio', parts: f.parts, columns: f.columns.filter((c) => !gone.includes(c)) }; };

describe('What there is to choose from', () => {
  it('ticks everything at first but what may say who someone is, and what can\'t be stored', () => {
    const offer = offerOf(from), first = firstChoice(offer);
    expect(offer.columns.filter((c) => c.personal)).toEqual([]);
    expect(first.columns).toHaveLength(from.profile.columns.length);
    expect(offer.parts.find((p) => p.id === 'sql').stays).toMatch(/SQL/);
    // A scratch note is offered, for the engineers only.
    expect(offer.parts.find((p) => p.id === 'note').kind).toBe('note');
    expect(first.parts).not.toContain('note');
    const { metadata } = promote(from, { title: 'T', columns: first.columns, parts: [...first.parts, 'note'] }, source());
    expect(JSON.stringify(metadata)).not.toContain(notesSent(from.tiles, ['note']));
    expect(notesSent(from.tiles, first.parts)).toBe('');
    const people = offerOf({ ...from, profile: { ...from.profile, columns: [...from.profile.columns, { name: 'email', type: 'VARCHAR', nullPct: 0, distinct: 9 }] } });
    expect(people.columns.at(-1)).toMatchObject({ name: 'email', personal: 'an email address' });
    expect(firstChoice(people).columns).not.toContain('email');
  });
  it('says what each chart and question needs, and which columns the definitions can\'t do without', () => {
    const { columns, parts } = offerOf(from), needs = (id) => [...parts.find((p) => p.id === id).needs].sort();
    expect(needs('lent_by_state')).toEqual(['addr_state', 'loan_amount']);
    expect(needs('by_term_months')).toEqual(['term_months']);
    expect(needs('ca_only')).toEqual(['addr_state']);
    expect(needs('q2')).toEqual(['addr_state']);
    expect(needs('int_rate_hist')).toEqual(['int_rate']);
    expect(columns.filter((c) => c.locked).map((c) => c.name)).toContain('loan_status');
    expect(columns.find((c) => c.name === 'term_months').locked).toBeUndefined();
  });
});

describe('Promoting', () => {
  it('stores everything when nothing is left out, with what it was made from', () => {
    const { metadata: m, leftOut } = promote(from, without(), source());
    expect(leftOut).toEqual([]);
    expect(m.layout.header).toEqual({ title: 'Portfolio', takeaway: { text: 'Loans grew.' } });
    expect(m.datasets[0].pulled).toEqual({ from: 'file', at: '2026-12-25T10:00:00.000Z' });
    expect(m.questions.map((q) => q.id)).toEqual(['q1', 'q2']);
    expect(m.layout.tiles.map((t) => t.id)).toContain('words');
    expect(JSON.stringify(m)).not.toMatch(/SCRATCH|SELECT/);
  });
  it('leaves no trace of a column that is left out: its name, its values, or what needs it', () => {
    const { metadata: m, leftOut } = promote(from, without('addr_state'), source());
    expect(leftOut.map((l) => l.id).sort()).toEqual(['ca_only', 'lent_by_state', 'q2']);
    expect(leftOut[0].why).toContain('addr_state');
    expect(JSON.stringify(m)).not.toMatch(/addr_state|SECRET_STATE/);
    expect(m.layout.rail).toEqual(['grade']);
    expect(m.layout.presets).toEqual({ kept: [{ name: 'Best', filters: [{ column: 'grade', keep: ['A'] }] }], removed: [{ id: 'grade:B', name: 'B' }] });
  });
  it('stores only the charts and questions chosen', () => {
    const { metadata: m, leftOut } = promote(from, { ...without(), parts: ['by_term_months', 'q1'] }, source());
    expect([m.layout.tiles.map((t) => t.id), m.questions.map((q) => q.id), leftOut]).toEqual([['by_term_months'], ['q1'], []]);
  });
  it('refuses to leave out what the definitions or the dashboard\'s filters are made from', () => {
    expect(() => promote(from, without('loan_status'), source())).toThrow(/"loan_status" can't be left out/);
    const filtered = { ...from, doc: { ...from.doc, layout: { ...from.doc.layout, filters: [{ field: 'term_months', keep: [36] }] } } };
    expect(() => promote(filtered, without('term_months'), source())).toThrow(/filtered by it/);
  });
  it('says so where a column may say who someone is and was included', () => {
    const more = { name: 'member_id', type: 'BIGINT', nullPct: 0, distinct: 5 };
    const people = { ...from, profile: { ...from.profile, columns: [...from.profile.columns, more] } };
    const chosen = { title: 'x', parts: [], columns: [...without().columns, 'member_id'] };
    const { metadata: m } = promote(people, chosen, { ...source(), columns: [...source().columns, { name: 'member_id', type: 'BIGINT' }] });
    expect(m.datasets[0].columns.filter((c) => c.personal)).toEqual([{ name: 'member_id', type: 'BIGINT', personal: true }]);
  });
  it('gives a reader the same numbers from the chosen columns alone', () => {
    const { metadata: m } = promote(from, without('addr_state', 'term_months'), source()), [{ columns }] = m.datasets;
    const view = pack.viewName, charts = (brief, tiles) => tiles.filter((t) => t.source.kind === 'brief' && t.id !== 'int_rate_hist').map((t) => [t.id, specOf(t, pack.charts(brief).find((c) => c.id === t.source.chartId))]);
    const numbers = (brief, profile, tiles) => {
      run(`CREATE OR REPLACE VIEW "${view}" AS ${pack.compileSelect(brief)}`);
      const ctx = { brief, measures: pack.measures(brief), fields: semanticTypes(profile, pack.derivedColumns, brief), view };
      return Object.fromEntries(charts(brief, tiles).map(([id, spec]) => { const q = compileQuery({ ...spec, mark: 'table' }, ctx, view, true); return [id, run(q.sql).map((r) => Object.values(r).map((v) => (typeof v === 'number' ? Number(v.toPrecision(10)) : String(v))))]; }));
    };
    const before = numbers(from.doc.brief, from.profile, from.tiles);
    run(writeCsvSql('raw', columns, 'promoted.csv'));
    run(`DROP VIEW "${view}"`); run('ALTER TABLE raw RENAME TO mine');
    run(readCsvSql('raw', columns, 'promoted.csv'));
    expect(run('DESCRIBE raw').map((c) => c.column_name)).toEqual(columns.map((c) => c.name));
    const part = { ...from.profile, columns: from.profile.columns.filter((c) => columns.some((x) => x.name === c.name)) }, brief = briefFrom(m, pack, part);
    const after = numbers(brief, part, layoutOfMetadata(m).tiles);
    expect(Object.keys(after)).toEqual(['rate_by_month', 'rate_by_grade']);
    for (const id of Object.keys(after)) expect(after[id], id).toEqual(before[id]);
  });
});

describe('The next version with new data', () => {
  const last = () => promote(from, { title: 'Loans', ...firstChoice(offerOf(from)) }, source()).metadata;
  let now;
  beforeAll(() => { now = { made: madeWith(pack), name: 'loans-january.csv', columns: source().columns, pulled: { from: 'file', at: '2027-01-25T10:00:00.000Z' } }; });
  it('keeps everything but the data, and nothing in it is confirmed', () => {
    const old = last(), next = renew({ ...old, brief: old.brief.map((f) => ({ ...f, confirmed: true })) }, from, now);
    expect(next.layout).toEqual(old.layout);
    expect(next.questions).toEqual(old.questions);
    expect(next.brief.map((f) => f.value)).toEqual(old.brief.map((f) => f.value));
    expect(next.brief.some((f) => f.confirmed)).toBe(false);
    expect(next.datasets[0]).toMatchObject({ name: 'loans-january.csv', pulled: now.pulled });
  });
  it('takes only the columns the last one had, and whole numbers of another size', () => {
    const next = renew(last(), from, { ...now, columns: [...now.columns.map((c) => (c.name === 'loan_amount' ? { ...c, type: 'BIGINT' } : c)), { name: 'email', type: 'VARCHAR' }] });
    expect(next.datasets[0].columns.map((c) => c.name)).toEqual(now.columns.map((c) => c.name));
    expect(next.datasets[0].columns.find((c) => c.name === 'loan_amount').type).toBe('BIGINT');
  });
  it('says what is missing, or is something else now', () => {
    expect(() => renew(last(), from, { ...now, columns: now.columns.filter((c) => c.name !== 'grade') })).toThrow('This data has no "grade"');
    expect(() => renew(last(), from, { ...now, columns: now.columns.map((c) => (c.name === 'issue_date' ? { ...c, type: 'VARCHAR' } : c)) })).toThrow('"issue_date" was a date and is a text here');
  });
});
