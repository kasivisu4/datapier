import { describe, expect, it } from 'vitest';
import { reduceBrief, emptyBrief } from '../core/brief';
import type { DatasetProfile } from '../core/types';
import { lendingPack } from './lending';
import { genericPack } from './generic';
import { pickPack } from '.';
import { fieldsUsedBy } from './shared';

const loans: DatasetProfile = {
  table: 'raw', fileName: 'loans.csv', rows: 100, fingerprint: 'x',
  columns: [
    { name: 'loan_id', type: 'VARCHAR', nullPct: 0, distinct: 100 },
    { name: 'issue_date', type: 'DATE', nullPct: 0, distinct: 90, min: '2023-01-01', max: '2025-10-12' },
    { name: 'loan_amount', type: 'BIGINT', nullPct: 0, distinct: 80 },
    { name: 'loan_status', type: 'VARCHAR', nullPct: 0, distinct: 5 },
    { name: 'days_past_due', type: 'BIGINT', nullPct: 0, distinct: 40 },
    { name: 'addr_state', type: 'VARCHAR', nullPct: 0, distinct: 20 },
  ],
};

const sales: DatasetProfile = {
  table: 'raw', fileName: 'sales.csv', rows: 50, fingerprint: 'y',
  columns: [
    { name: 'order_date', type: 'DATE', nullPct: 0, distinct: 40 },
    { name: 'revenue', type: 'DOUBLE', nullPct: 0, distinct: 50 },
    { name: 'channel', type: 'VARCHAR', nullPct: 0, distinct: 4 },
  ],
};

const brief = reduceBrief(emptyBrief(), { type: 'draft', fields: lendingPack.draftFields(loans) });

describe('pack choice', () => {
  it('picks lending for loan data and the generic pack otherwise', () => {
    expect(pickPack(loans).id).toBe('lending');
    expect(pickPack(sales).id).toBe('generic');
  });
});

describe('lending pack', () => {
  it('maps columns by name', () => {
    expect(brief.fields.amount.value).toBe('loan_amount');
    expect(brief.fields.state.value).toBe('addr_state');
    expect(brief.fields.grade.value).toBeNull();
  });

  it('notices a partial latest month and leaves it out by default', () => {
    expect(brief.fields.partial_month.value).toBe('exclude');
    expect(lendingPack.compileSelect(brief)).toMatch(/WHERE .* < \(SELECT date_trunc/);
  });

  it('compiles the default definition into the view', () => {
    expect(lendingPack.compileSelect(brief)).toContain('coalesce("days_past_due", 0) >= 90');
    const sixty = reduceBrief(brief, { type: 'set', id: 'default_def', value: 'dpd60', by: 'user' });
    expect(lendingPack.compileSelect(sixty)).toContain('>= 60');
  });

  it('reads which Brief fields a query depends on from the SQL', () => {
    const sql = 'SELECT addr_state, sum(default_weight) / sum(rate_weight) FROM loans GROUP BY 1';
    expect(fieldsUsedBy(sql, brief, lendingPack)).toEqual(expect.arrayContaining(['default_def', 'rate_basis', 'partial_month', 'state']));
    expect(fieldsUsedBy('SELECT loan_status, count(*) FROM raw GROUP BY 1', brief, lendingPack)).toEqual(['status']);
  });
});

describe('generic pack', () => {
  const g = reduceBrief(emptyBrief(), { type: 'draft', fields: genericPack.draftFields(sales) });
  it('picks a date, a measure and a category', () => {
    expect([g.fields.date.value, g.fields.measure.value, g.fields.category.value]).toEqual(['order_date', 'revenue', 'channel']);
  });
  it('builds charts and KPIs without any domain knowledge', () => {
    expect(genericPack.charts(g).map((c) => c.spec.mark)).toEqual(['line', 'bar', 'bar', 'histogram']);
    expect(genericPack.measures(g).map((m) => m.id)).toEqual(['rows', 'total', 'average']);
    expect(genericPack.kpis(g).map((k) => k.label)).toEqual(['Rows', 'Total revenue', 'Average revenue']);
  });
});

describe('A column that may say who someone is', () => {
  const tickets: DatasetProfile = {
    table: 'raw', fileName: 'tickets.csv', rows: 180, fingerprint: 'z',
    columns: [
      { name: 'agent_email', type: 'VARCHAR', nullPct: 0, distinct: 6 },
      { name: 'queue', type: 'VARCHAR', nullPct: 0, distinct: 4 },
      { name: 'customer_number', type: 'BIGINT', nullPct: 0, distinct: 170 },
      { name: 'cost', type: 'DOUBLE', nullPct: 0, distinct: 90 },
    ],
  };
  const drafted = (columns = tickets.columns) => Object.fromEntries(genericPack.draftFields({ ...tickets, columns }).map((f) => [f.id, f]));
  it('is never the main category or measure by itself, nor offered as one', () => {
    expect([drafted().category.value, drafted().measure.value]).toEqual(['queue', 'cost']);
    expect(drafted().category.options.map((o) => o.id)).toEqual(['queue']);
    expect([drafted(tickets.columns.filter((c) => c.name !== 'queue')).category.value, drafted([tickets.columns[2]]).measure.value]).toEqual([null, null]);
  });
});
