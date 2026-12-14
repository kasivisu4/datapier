// The catalog the docs page and the MCP server read. This test writes it: after changing a Tool, run
// `pnpm catalog`, and say in CHANGELOG.md what changed.
import { describe, expect, it, vi } from 'vitest';
import pkg from '../../package.json';
import changelog from '../../CHANGELOG.md?raw';
import { READ_DASHBOARD, READ_DASHBOARD_TOOL, stableSchema, type Catalog } from '../core/catalog';
import type { Tool } from '../core/tool';
import { emptyBrief, reduceBrief } from '../core/brief';
import { emptyLayout } from '../core/layout';
import type { DatasetProfile } from '../core/types';
import { GROUPS } from './content';

vi.stubGlobal('location', new URL('http://localhost/'));
const { TOOLS, RUN_TOOLS } = await import('../tools');
const { useApp, pack } = await import('../app/store');
const { packById } = await import('../domain');

type Ctx = { state: ReturnType<typeof useApp.getState>; pack: ReturnType<typeof pack> };
const schemas = () => Object.fromEntries((Object.values(TOOLS) as Tool<unknown, Ctx>[]).map((t) => [t.id, t.args({ state: useApp.getState(), pack: pack() }).json]));
const empty = schemas();
// The same Tools with a file open, to tell its tiles, columns and measures from choices that are always there.
const open = packById('lending');
const column = (name: string, type: string) => ({ name, type, nullPct: 0, distinct: 5, top: [] });
const profile = { table: 'raw', fileName: 'loans.csv', rows: 100, fingerprint: 'x', columns: [column('loan_id', 'VARCHAR'), column('issue_date', 'DATE'), column('loan_amount', 'DOUBLE'), column('loan_status', 'VARCHAR'), column('days_past_due', 'BIGINT'), column('grade', 'VARCHAR'), column('addr_state', 'VARCHAR'), column('int_rate', 'DOUBLE')] } as unknown as DatasetProfile;
useApp.setState({ packId: open.id, profile, history: { present: { brief: reduceBrief(emptyBrief(), { type: 'draft', fields: open.draftFields(profile) }), layout: emptyLayout() }, past: [] } });
const withFile = schemas();

const offered = new Set(RUN_TOOLS().map((t) => t.id));
const all = Object.values(TOOLS) as Tool<unknown, Ctx>[];
const catalog: Catalog = {
  version: pkg.version,
  tools: [READ_DASHBOARD_TOOL, ...all.filter((t) => offered.has(t.id) || !t.model).map((t) => ({
    id: t.id, group: t.group, summary: t.summary, effect: t.effect, who: t.model ? 'model' as const : 'person' as const, examples: t.examples ?? [], args: stableSchema(empty[t.id], withFile[t.id]),
  }))],
};

describe('The catalog', () => {
  it('is up to date (if not: pnpm catalog)', async () => {
    await expect(`${JSON.stringify(catalog, null, 2)}\n`).toMatchFileSnapshot('./tools.json');
  });
  it('has every Tool a connected model is offered', () => {
    expect(catalog.tools.filter((t) => t.who === 'model').map((t) => t.id).sort()).toEqual([...offered].sort());
    expect(offered.has(READ_DASHBOARD)).toBe(false);
  });
  it('lets an agent name any tile, column or measure, whatever file is open', () => {
    const arg = (id: string, ...path: string[]) => path.reduce((v, k) => v[k], catalog.tools.find((t) => t.id === id)!.args as any);
    const anyOf = (v: any) => v.anyOf?.find((x: any) => x.type === 'object') ?? v;
    expect(JSON.stringify(catalog)).not.toContain('"enum":[]');
    for (const a of [arg('filter.set', 'properties', 'on'), arg('filter.clear', 'properties', 'on'), arg('chart.update', 'properties', 'tile'), arg('data.profileColumn', 'properties', 'column'), anyOf(arg('chart.create', 'properties', 'spec', 'properties', 'y')).properties.measure]) {
      expect(a).toMatchObject({ type: 'string', description: expect.stringContaining(READ_DASHBOARD) });
      expect(a.enum).toBeUndefined();
    }
    expect(arg('filter.set', 'properties', 'on').description).toContain('"dashboard"');
    expect(arg('chart.create', 'properties', 'spec', 'properties', 'mark').enum).toContain('bar');
  });
  it('gives every Tool a name MCP clients accept, and no two the same', () => {
    const names = catalog.tools.map((t) => t.id.replace('.', '_'));
    for (const n of names) expect(n).toMatch(/^[a-zA-Z0-9_]{1,64}$/);
    expect(new Set(names).size).toBe(names.length);
  });
  it('has every group described on the docs page', () => expect([...new Set(catalog.tools.map((t) => t.group))].filter((g) => !GROUPS[g])).toEqual([]));
});

describe('Versions', () => {
  it('the newest one in CHANGELOG.md is the one in package.json', () => {
    expect(changelog.match(/^## (\S+) — \d{4}-\d{2}-\d{2}$/m)?.[1]).toBe(pkg.version);
  });
});
