// Pipeline & Sources: the SQL of a saved draft whose source files are not open here.
import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeRunner';
import { flowOf } from '../core/flow';
import { PIPELINE_COMPILER, withColumns, type GoldStep, type Pipeline, type Source } from '../core/pipeline';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => false }));
const { selectAt } = await import('./workbench');

const AT = '2026-12-28T10:00:00.000Z', by = { by: 'user' as const, reason: '' };
const source = (id: string, columns: Record<string, string>): Source => ({ id, name: `${id}.csv`, pulled: { from: 'file', at: AT }, columns: Object.entries(columns).map(([name, type]) => ({ name, type })) });
const orders = source('orders', { id: 'BIGINT', buyer: 'BIGINT', amount: 'DOUBLE' });
const buyers = source('buyers', { buyer: 'BIGINT', email: 'VARCHAR', city: 'VARCHAR' });
const lookup = { ...by, id: 'look', op: 'lookup' as const, to: 'buyers', on: [{ left: 'buyer', right: 'buyer' }], expect: 'many-to-one' as const };
const pipeline = (): Pipeline => withColumns({
  v: 1, compiler: PIPELINE_COMPILER, request: '', sources: [orders, buyers], silver: [],
  gold: { grain: [], from: 'orders', steps: [lookup as GoldStep], columns: [] },
});

describe('The SQL a saved multi-source draft runs', () => {
  it('is the compiled pipeline, even when the source files are not open', () => {
    const flow = flowOf(pipeline());
    const at = selectAt({ flow, made: true, runs: false, alias: {}, sources: [] }, null);
    expect(at).not.toBeNull();
    expect(at!.sql).toContain('LEFT JOIN');
    expect(at!.sql).not.toBe('SELECT * FROM "raw"');
    expect(at!.reads).toBe('SELECT * FROM "raw"');
  });
});
