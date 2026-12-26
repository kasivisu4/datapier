// Build says whether a version is published, and only shows it then.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeStorage } from '../app/fakeRunner';
import type { OpenProduct } from '../app/store';
import type { BriefField } from '../core/types';

vi.stubGlobal('sessionStorage', fakeStorage());
vi.stubGlobal('location', new URL('http://localhost/'));
vi.mock('../engine/duckdb', async (real) => ({ ...(await real<object>()), isLive: () => false }));
const { useApp } = await import('../app/store');
const { DefinitionRow } = await import('./Review');
const { StatePill } = await import('./Shell');

const field: BriefField = { id: 'late', kind: 'definition', label: 'What counts as late', options: [{ id: 'a', label: 'After 3 days' }, { id: 'b', label: 'After a week' }], value: 'a', status: 'assumed', source: 'rule' } as unknown as BriefField;
/** Rendered on a server, a store shows the state it started with. */
const draw = (product: unknown, what: React.ReactElement) => { Object.assign(useApp.getInitialState(), { product: product as OpenProduct | null }); return renderToStaticMarkup(what); };
const published = { kind: 'published', title: 'Orders', at: { version: 2, reviews: [] } }, draft = (submitted: boolean) => ({ kind: 'draft', title: 'Orders', at: { version: 2, reviews: [], submitted } });

describe('The badge beside the name in Build', () => {
  it.each([['Published', published], ['In review', draft(true)], ['Draft', draft(false)], ['Draft', null]])('says %s', (words, product) => {
    expect(draw(product, <StatePill />)).toMatch(new RegExp(`>${words}<`));
  });
});

describe('A definition in Build', () => {
  it('can only be read in a published version', () => {
    const html = draw(published, <DefinitionRow field={field} />);
    expect(html).not.toMatch(/<select|<button|<input/);
    expect(html).toContain('After 3 days'); expect(html).toContain('Assumed');
  });
  it('says when it was checked', () => {
    expect(draw({ ...published, at: { version: 2, reviews: [{ kind: 'definition', item: 'late' }] } }, <DefinitionRow field={field} />)).toContain('✓ Checked');
  });
  it('can be changed in your own work', () => {
    expect(draw(null, <DefinitionRow field={field} />)).toMatch(/<select[\s\S]*Confirm/);
  });
});
