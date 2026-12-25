import { describe, expect, it } from 'vitest';
import { PACKS, packById } from '../domain';
import { emptyBrief, reduceBrief } from './brief';
import { briefFrom, withNewScales, readShare, shareIdIn, shareLink, toShare } from './share';
import type { DatasetProfile } from './types';

const ids = PACKS.map((p) => p.id);
const pack = packById('generic');
const column = (name: string, type: string, distinct = 12) => ({ name, type, nullPct: 0, distinct });
const profile: DatasetProfile = {
  table: 'raw', fileName: 'orders.csv', rows: 500, fingerprint: 'now',
  columns: [column('id', 'BIGINT', 500), column('region', 'VARCHAR', 5), column('channel', 'VARCHAR', 4), column('price', 'DOUBLE', 300), column('ordered', 'DATE', 90)],
};
const drafted = () => reduceBrief(emptyBrief(), { type: 'draft', fields: pack.draftFields(profile) });
/** A share as it arrives: through JSON. */
const sent = (x: unknown) => JSON.parse(JSON.stringify(x));
const tile = (patch: unknown, source: unknown = { kind: 'chart' }) => ({ id: 't', source, patch });
const withTile = (t: unknown) => sent({ ...toShare('generic', { brief: drafted(), layout: { tiles: [] } }, profile.columns), layout: { tiles: [t] } });

describe('share links', () => {
  it('brings back every choice in the Brief, and which were confirmed', () => {
    let brief = drafted();
    const role = brief.order.find((id) => brief.fields[id].kind === 'role' && brief.fields[id].value === 'region')!;
    brief = reduceBrief(brief, { type: 'set', id: role, value: 'channel', by: 'user', fingerprint: 'then' });
    const back = briefFrom(readShare(sent(toShare('generic', { brief, layout: { tiles: [] } }, profile.columns)), ids), pack, profile);
    expect(back.order.map((id) => [id, back.fields[id].value, back.fields[id].status])).toEqual(brief.order.map((id) => [id, brief.fields[id].value, brief.fields[id].status]));
    expect(back.fields[role].confirmedOn).toBe('now');
  });

  it('takes the headings, text and takeaways along, and leaves notes behind', () => {
    const block = (id: string, source: unknown) => ({ id, source, patch: {} });
    const layout = { tiles: [block('h', { kind: 'heading', text: 'Where' }), block('w', { kind: 'text', text: 'How', style: 'callout', suggested: true }), block('n', { kind: 'text', text: 'Ask Priya', style: 'note' }), { ...tile({}), takeaway: { text: 'Up', suggested: true, rows: 'k3x9a' } }], header: { title: 'Loans', takeaway: { text: 'Fewer', suggested: true } }, rail: ['grade'], presets: { kept: [{ name: 'North 2025', filters: [{ column: 'region', keep: ['North'], label: 'North' }, { column: 'day', min: '2025-01-01' }] }], removed: [{ id: 'a:b', name: 'Other' }] } };
    const out = sent(toShare('generic', { brief: drafted(), layout: layout as never }, profile.columns));
    expect(JSON.stringify(out)).not.toContain('Priya');
    const back = readShare(out, ids).layout;
    expect(back.tiles.map((t) => t.id)).toEqual(['h', 'w', 't']);
    expect(back.header).toEqual(layout.header);
    expect(back.rail).toEqual(['grade']);
    expect(back.presets).toEqual(layout.presets);
  });

  it('takes the saved groupings along, and opens a link made before there were any', () => {
    const groupings = [{ column: 'region', name: 'Side', groups: [{ name: 'Inland', values: ['North'] }] }], brief = { ...drafted(), groupings };
    const out = sent(toShare('generic', { brief, layout: { tiles: [] } }, profile.columns));
    expect(briefFrom(readShare(out, ids), pack, profile).groupings).toEqual(groupings);
    expect(briefFrom(readShare({ ...(out as object), groupings: [{ ...groupings[0], column: 'gone' }] }, ids), pack, profile).groupings).toBeUndefined();
    const before = sent(toShare('generic', { brief: drafted(), layout: { tiles: [] } }, profile.columns));
    expect(before).not.toHaveProperty('groupings');
    expect(briefFrom(readShare(before, ids), pack, profile).groupings).toBeUndefined();
  });

  it('brings back the Layout as it was', () => {
    const layout = {
      tiles: [
        tile({ mark: 'bar', x: { field: 'region', sort: 'value', top: 10 }, y: { field: 'price', aggregate: 'mean', relative: 'average' }, color: null, title: 'Price', scales: { value: { type: 'sqrt', max: 40 }, color: { scheme: 'viridis' } }, look: { width: 62.5, hue: 'teal', area: false, curve: 'smooth', grid: false, at: { x: 0, y: 9, w: 6, h: 12 } },
          notes: [{ kind: 'highlight', top: 1 }, { kind: 'callout', category: 'North', text: 'New shop' }, { kind: 'line', value: 'overall', label: 'Average' }, { kind: 'line', value: 12.5, label: 'Goal' }],
          filter: [{ field: 'price', min: 1, max: 9 }] }),
        { ...tile({}, { kind: 'sql', sql: 'SELECT 1' }), id: 'u', dismissed: ['logScale'] },
      ],
      filters: [{ role: 'category', keep: ['North', 3, true], label: 'Mine' }],
    };
    expect(readShare(sent({ ...toShare('generic', { brief: drafted(), layout: { tiles: [] } }, profile.columns), layout }), ids).layout).toEqual(layout);
  });

  it('opens a chart drawn as a list, and refuses any other value there', () => {
    const list = tile({ mark: 'bar', x: { field: 'region' }, y: { measure: 'rows' }, look: { as: 'list' } });
    expect(readShare(withTile(list), ids).layout.tiles[0].patch).toEqual(list.patch);
    expect(readShare(withTile(tile({ mark: 'bar', look: { as: null } })), ids).layout.tiles[0].patch).toEqual({ mark: 'bar', look: { as: null } });
    expect(() => readShare(withTile(tile({ look: { as: 'url(x)' } })), ids)).toThrow(/can't be read/);
  });

  it('opens a link from 0.2.0, which kept the scale in look, as it was drawn then', () => {
    const old = (mark: string, spec: object) => withTile(tile({ mark, ...spec, look: { scale: 'log', hue: 'teal' } }));
    const open = (doc: unknown) => withNewScales(readShare(doc, ids).layout, [], drafted(), profile).tiles[0].patch;
    expect(open(old('bar', { x: { field: 'region' }, y: { measure: 'rows' } }))).toMatchObject({ scales: { value: { type: 'log' } }, look: { hue: 'teal' } });
    expect(open(old('histogram', { x: { field: 'price' } })).scales).toEqual({ rows: { type: 'log' } });
    expect(open(old('histogram', { x: { field: 'price' } })).look).toEqual({ hue: 'teal' });
  });

  it('keeps reasons, evidence and settings out of the link', () => {
    const json = JSON.stringify(toShare('generic', { brief: drafted(), layout: { tiles: [] } }, profile.columns));
    expect(json).not.toMatch(/reason|impact|apiKey|baseUrl/);
  });

  it('refuses text where the chart language has fixed words, so none reaches SQL', () => {
    const evil = "month', x) FROM raw; --";
    for (const bad of [
      { x: { field: 'ordered', time: evil } }, { y: { field: 'price', aggregate: evil } }, { x: { field: 'price', bin: evil } }, { x: { field: 'region', top: '1; DROP' } },
      { mark: evil }, { notes: [{ kind: 'line', value: evil, label: 'a' }] }, { x: { field: 'a', role: 'b' } }, { x: { sql: 'x' } }, { look: { height: '1px;x' } }, { look: { hue: 'url(x)' } }, { scales: { color: { scheme: 'url(x)' } } }, { scales: { value: { min: '1; DROP' } } }, { look: { at: { x: 0, y: 0, w: 99, h: 9 } } },
    ]) expect(() => readShare(withTile(tile(bad)), ids), JSON.stringify(bad)).toThrow(/can't be read/);
    expect(() => readShare(withTile(tile({}, { kind: 'html', html: '<b>' })), ids)).toThrow(/can't be read/);
  });

  it('ignores columns and options the data does not have', () => {
    const share = readShare(sent(toShare('generic', { brief: drafted(), layout: { tiles: [] } }, profile.columns)), ids);
    const forged = { ...share, brief: [...share.brief.map((f) => ({ ...f, value: '"; DROP TABLE raw; --', confirmed: true })), { id: 'nope', value: 'x', confirmed: true, by: 'user' as const }] };
    const back = briefFrom(forged, pack, profile);
    expect(back.order.map((id) => [id, back.fields[id].value, back.fields[id].status])).toEqual(drafted().order.map((id) => [id, drafted().fields[id].value, drafted().fields[id].status]));
  });

  it('says what is wrong with a link it cannot open', () => {
    const ok = sent(toShare('generic', { brief: drafted(), layout: { tiles: [] } }, profile.columns));
    expect(() => readShare({ ...ok, v: 2 }, ids)).toThrow(/newer version/);
    expect(() => readShare({ ...ok, pack: 'space' }, ids)).toThrow(/Domain pack "space"/);
    expect(() => readShare({ ...ok, columns: [{ name: 'a', type: "INT'}); DROP TABLE raw; --" }] }, ids)).toThrow(/type/);
    expect(() => readShare(null, ids)).toThrow(/can't be read/);
    expect(() => readShare({ ...ok, layout: { tiles: [tile({}), tile({})] } }, ids)).toThrow(/same id/);
  });

  it('finds the id in an address', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(shareIdIn(new URL(shareLink('https://example.com/app/', id)).hash)).toBe(id);
    expect(shareIdIn('#share=1111')).toBe('bad');
    expect(shareIdIn('')).toBeNull();
    expect(shareIdIn('#other')).toBeNull();
  });
});
