// What a Data Product may store. Most of these check what it refuses.
import { describe, expect, it } from 'vitest';
import { emptyBrief, reduceBrief } from './brief';
import type { Doc } from './edit';
import type { Tile } from './layout';
import { readMetadata, toMetadata, type ProductMetadata } from './metadata';
import type { QuestionSpec } from './questionSpec';
import type { BriefField } from './types';

const made = { format: 1, compiler: 1, pack: { id: 'generic', version: 1 } };
const field = (id: string, value: string): BriefField => ({ id, label: id, kind: 'role', value, options: [{ id: value, label: value, evidence: 'EVIDENCE 41%' } as never], status: 'assumed', source: 'model', reason: 'REASON', affectsNumbers: true, impact: { metric: 'IMPACT', before: 12.5, after: 13.5 } as never, confirmedOn: 'FINGERPRINT' });
const brief = reduceBrief(reduceBrief(emptyBrief(), { type: 'draft', fields: [field('category', 'region'), field('measure', 'price')] }), { type: 'groupings', groupings: [{ column: 'region', name: 'Coasts', groups: [{ name: 'East', values: ['NY'] }] }], by: 'user' });

const tiles: Tile[] = [
  { id: 'by_category', source: { kind: 'brief', chartId: 'by_category' }, patch: {} },
  { id: 'c1', source: { kind: 'chart', asked: { question: 'Which region sells most?', explanation: 'Sales by region.' } }, patch: { mark: 'bar', x: { field: 'region' }, y: { measure: 'total', share: 'total' }, filter: [{ field: 'region', drop: ['Test'] }], title: 'Sales' }, takeaway: { text: 'The north leads.' }, dismissed: ['top'] },
  { id: 'h1', source: { kind: 'heading', text: 'Where we sell' }, patch: {} },
  { id: 't1', source: { kind: 'text', text: 'Some words.', style: 'callout' }, patch: {} },
  { id: 'n1', source: { kind: 'text', text: 'SCRATCH', style: 'note' }, patch: {} },
  { id: 's1', source: { kind: 'sql', sql: 'SELECT 1 AS mine' }, patch: {} },
  { id: 'a1', source: { kind: 'answer', sql: 'SELECT 2 AS theirs', question: 'q', uses: [] }, patch: {} },
];
const question: QuestionSpec & { id: string } = { id: 'q1', question: 'How many?', title: 'Rows', chart: { mark: 'number', y: { measure: 'rows' } }, explanation: 'All rows.' };
const dataset = { id: 'main', name: 'orders.csv', columns: [{ name: 'region', type: 'VARCHAR', nullPct: 3, distinct: 4, min: 'MIN', max: 'MAX', top: ['TOP'] }, { name: 'tags', type: 'VARCHAR[]' }] as never };
const make = () => toMetadata({ made, dataset, doc: { brief, layout: { tiles: tiles.slice(1), filters: [{ field: 'price', min: 5 }], header: { title: 'Orders' } } } as Doc, tiles, questions: [{ ...question, rows: [{ secret: 1 }] } as never] });

/** The metadata with one place in it changed. */
const changed = (change: (m: any) => void) => () => { const m = structuredClone(make().metadata) as ProductMetadata; change(m); return readMetadata(m); };

describe('Metadata of a Data Product', () => {
  it('holds the specs, and says what every chart and question reads', () => {
    const { metadata: m } = make();
    expect(m.layout.tiles.map((t) => [t.id, t.datasetId])).toEqual([['by_category', 'main'], ['c1', 'main'], ['h1', undefined], ['t1', undefined]]);
    expect(m.questions).toEqual([{ ...question, datasetId: 'main' }]);
    expect(m.datasets).toEqual([{ id: 'main', name: 'orders.csv', columns: [{ name: 'region', type: 'VARCHAR' }, { name: 'tags', type: 'VARCHAR' }] }]);
    expect(m.brief[0]).toEqual({ id: 'category', value: 'region', confirmed: false, by: 'model' });
    expect(readMetadata(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });

  it('leaves out SQL and scratch notes, and says why', () => {
    expect(make().leftOut.map((l) => l.id)).toEqual(['n1', 's1', 'a1']);
    expect(make().leftOut[1].why).toMatch(/SQL/);
  });

  it('holds no SQL, results, statistics, evidence or notes', () => {
    const text = JSON.stringify(make().metadata);
    for (const word of ['SELECT', 'secret', 'MIN', 'MAX', 'TOP', 'nullPct', 'distinct"', 'EVIDENCE', 'REASON', 'IMPACT', 'FINGERPRINT', 'SCRATCH', 'dismissed']) expect(text).not.toContain(word);
  });

  it.each<[string, (m: any) => void, RegExp]>([
    ['rows', (m) => { m.rows = [[1]]; }, /unknown field "rows"/],
    ['a result on a question', (m) => { m.questions[0].rows = [[1]]; }, /unknown field "rows"/],
    ['SQL on a question', (m) => { m.questions[0].sql = 'SELECT 1'; }, /unknown field "sql"/],
    ['statistics of a column', (m) => { m.datasets[0].columns[0].max = 'x'; }, /unknown field "max"/],
    ['evidence of a definition', (m) => { m.brief[0].evidence = 'x'; }, /unknown field "evidence"/],
    ['a field inside a chart', (m) => { m.layout.tiles[1].patch.values = [1]; }, /unknown field "values"/],
    ['a SQL tile', (m) => { m.layout.tiles.push({ id: 's', source: { kind: 'sql', sql: 'SELECT 1' }, patch: {}, datasetId: 'main' }); }, /written as SQL/],
    ['a scratch note', (m) => { m.layout.tiles.push({ id: 's', source: { kind: 'text', text: 'x', style: 'note' }, patch: {} }); }, /can't be stored/],
    ['a chart that names no data', (m) => { delete m.layout.tiles[1].datasetId; }, /datasetId is required/],
    ['a chart of data not in the list', (m) => { m.layout.tiles[1].datasetId = 'other'; }, /"other", which isn't in its list/],
    ['a question about data not in the list', (m) => { m.questions[0].datasetId = 'other'; }, /isn't in its list/],
    ['no data', (m) => { m.datasets = []; }, /names no dataset/],
    ['a second dataset', (m) => { m.datasets.push({ ...m.datasets[0], id: 'b' }); }, /at most 1/],
    ['two charts with one id', (m) => { m.layout.tiles[1].id = 'by_category'; }, /two charts/],
    ['two questions with one id', (m) => { m.questions.push(m.questions[0]); }, /two questions/],
    ['no versions', (m) => { delete m.made; }, /made is required/],
    ['a newer format', (m) => { m.v = 2; }, /newer version/],
    ['very long text', (m) => { m.layout.tiles[3].source.text = 'x'.repeat(5000); }, /at most 4000/],
  ])('refuses %s', (_, change, why) => { expect(changed(change)).toThrow(why); });
});
