import { describe, expect, it } from 'vitest';
import { inline, markdown, plainWords } from './markdown';

describe('Markdown in blocks', () => {
  it('reads paragraphs, lists and tick boxes', () => {
    expect(markdown('Risk call\nTuesday\n\n- [ ] ask Priya\n- [x] send file\n\n1. first').map((b) => b.kind === 'list' ? [b.ordered, b.items.map((i) => i.done)] : b.kind))
      .toEqual(['paragraph', [false, [false, true]], [true, [undefined]]]);
  });
  it('reads bold, italic, code and links', () => {
    expect(inline('a **b** *c* `d` [e](https://x.io/1)').filter((i) => i.kind !== 'text')).toEqual([
      { kind: 'bold', text: 'b' }, { kind: 'italic', text: 'c' }, { kind: 'code', text: 'd' }, { kind: 'link', text: 'e', href: 'https://x.io/1' },
    ]);
  });
  it('leaves column names, sums and full stops alone', () => {
    expect(inline('loan_amount and int_rate, 2 * 3 * 4')).toEqual([{ kind: 'text', text: 'loan_amount and int_rate, 2 * 3 * 4' }]);
    expect(inline('see https://x.io.')[1]).toEqual({ kind: 'link', text: 'https://x.io', href: 'https://x.io' });
  });
  it('never makes a link that runs code, or HTML', () => {
    expect(inline('[x](javascript:alert(1)) <b>y</b>').every((i) => i.kind === 'text')).toBe(true);
  });
  it('gives the words alone', () => expect(plainWords('## Plan\n- **one**\n- two')).toBe('Plan one two'));
});
