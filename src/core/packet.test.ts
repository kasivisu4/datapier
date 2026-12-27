import { describe, expect, it } from 'vitest';
import type { Flag } from './flags';
import { packetHtml, packetName, packetOf, type PacketFrom } from './packet';

const olive = { userId: 'o', name: 'Olive' }, vic = { userId: 'v', name: 'Vic' }, at = '2026-12-27T10:00:00.000Z';
const flag = (over: Partial<Flag>): Flag => ({ id: 'f', version: 2, source: 'check', kind: 'rows_dropped', severity: 'error', title: 'Left out 60 rows', status: 'open', by: null, at, ...over });
const from = (over: Partial<PacketFrom> = {}): PacketFrom => ({
  product: { id: 'p', title: 'Loan <book>' }, version: 2, state: 'published', workspace: 'Sales', fourEyes: true, at, artifact: null, sqlSha256: null, signOff: null,
  metadata: { brief: [{ id: 'a', value: 'x', confirmed: false }, { id: 'b', value: null, confirmed: false }], made: {} } as unknown as PacketFrom['metadata'],
  labelOf: (id) => ({ label: `Label ${id}`, value: 'Means x' }), reviews: [{ kind: 'definition', item: 'a', by: olive, at }],
  flags: [flag({ status: 'overridden', override: { by: olive, at, note: 'Known <script>alert(1)</script>' } }), flag({ id: 'old', version: 1 }), flag({ id: 'q', source: 'reader_question', kind: 'question', title: 'Private question', by: vic })], ...over,
});

describe('A compliance packet', () => {
  it('holds this version\'s flags and overrides, and no reader\'s question', () => {
    const p = packetOf(from());
    expect(p.flags).toMatchObject([{ id: 'f', status: 'overridden', override: { by: olive } }]);
    expect(JSON.stringify(p)).not.toMatch(/Private question|Vic/);
    expect(p.definitions).toEqual([{ id: 'a', label: 'Label a', value: 'Means x', confirmed: false, checkedBy: olive, checkedAt: at }]);
    expect(packetName(p)).toBe('loan-book-v2-compliance');
  });
  it('prints as a page where nothing someone wrote can run', () => {
    const html = packetHtml(packetOf(from()));
    expect(html).not.toMatch(/<script|<book>/);
    expect(html).toContain('Known &#60;script&#62;');
    expect(html).toMatch(/Overridden by Olive, 2026-12-27 10:00 UTC/);
    expect(html).toContain('Not approved.');
    expect(packetHtml(packetOf(from({ signOff: { maker: vic, checker: olive, at, selfVerified: true, snapshotSha256: 'a'.repeat(64), sqlSha256: 'b'.repeat(64) } })))).toMatch(/No: the checker had also/);
  });
});
