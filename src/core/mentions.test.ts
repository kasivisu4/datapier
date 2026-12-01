import { describe, expect, it } from 'vitest';
import { completeMention, mentionAt, parseMentions, resolveMention } from './mentions';

const charts = [
  { id: 'rate_by_month', title: 'Default rate by month' },
  { id: 'rate_by_grade', title: 'Default rate by grade' },
  { id: 'lent_by_state', title: 'Amount lent by state' },
  { id: 'int_rate_hist', title: 'Average interest rate by State' },
];

describe('Chart mentions', () => {
  it('resolves quoted titles and single words that name one chart', () => {
    expect(parseMentions('top 10 on @"Amount lent by state" please', charts)).toEqual({ ids: ['lent_by_state'], bare: 'top 10 on please', unknown: [] });
    expect(parseMentions('make @interest a dot plot', charts).ids).toEqual(['int_rate_hist']);
  });

  it('keeps several mentions in order, once each', () => {
    expect(parseMentions('compare @"Default rate by month" with @"Amount lent by state" and @"Default rate by month"', charts).ids)
      .toEqual(['rate_by_month', 'lent_by_state']);
  });

  it('reports mentions that name no chart, or more than one', () => {
    expect(parseMentions('show @rate and @nothing', charts).unknown).toEqual(['rate', 'nothing']);
  });

  it('accepts a Tile id and ignores case and spacing', () => {
    expect(resolveMention('INT_RATE_HIST', charts)?.id).toBe('int_rate_hist');
    expect(resolveMention('amount  LENT by state', charts)?.id).toBe('lent_by_state');
  });

  it('finds the mention being typed, and completes it with a quoted title', () => {
    expect(mentionAt('top 10 on @amo', 14)).toEqual({ start: 10, query: 'amo' });
    expect(mentionAt('top 10 on @"Amount le', 21)).toEqual({ start: 10, query: 'Amount le' });
    expect(mentionAt('email a@b', 9)).toBeNull();
    expect(mentionAt('top @amount lent', 16)).toBeNull();
    const done = completeMention('top 10 on @amo', 14, 10, 'Amount lent by state');
    expect(done).toEqual({ text: 'top 10 on @"Amount lent by state" ', caret: 34 });
  });
});
