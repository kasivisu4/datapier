import { describe, expect, it } from 'vitest';
import { completeAt, mentionedIn, offered, typingMention } from './discussion';

const people = [{ userId: '1', name: 'Ana' }, { userId: '2', name: 'Ana Lima' }, { userId: '3', name: 'Bo Chen' }];
const ids = (text: string) => mentionedIn(text, people).map((p) => p.userId);

describe('mentions', () => {
  it('names the longest person that fits, whatever the case, once', () => {
    expect(ids('@ana lima can you check? @Ana Lima')).toEqual(['2']);
    expect(ids('ask @Ana, and @Bo Chen.')).toEqual(['1', '3']);
  });
  it('leaves an address, a longer word and a stranger alone', () => {
    expect(ids('mail team@ana.example')).toEqual([]);
    expect(ids('@Anabel @Bo @Cy')).toEqual([]);
  });
  it('knows the mention being typed at the caret', () => {
    expect(typingMention('hi @Bo', 6)).toEqual({ start: 3, query: 'Bo' });
    expect(typingMention('@', 1)).toEqual({ start: 0, query: '' });
    expect(typingMention('a@b', 3)).toBeNull();
    expect(typingMention('@Bo\nnext', 8)).toBeNull();
  });
  it('offers people by the start of any word of their name', () => {
    expect(offered('li', people).map((p) => p.userId)).toEqual(['2']);
    expect(offered('an', people).map((p) => p.userId)).toEqual(['1', '2']);
  });
  it('completes the name, with one space after it', () => {
    expect(completeAt('hi @bo there', 6, 3, 'Bo Chen')).toEqual({ text: 'hi @Bo Chen there', caret: 12 });
  });
});
