import { describe, expect, it } from 'vitest';
import { closersAhead, emptyPair, typeSign } from '../src/desktop/services/noteTyping';

/** Type into a line where "|" is the caret. */
function type(start: string, keys: string, inCode = false): string {
  let [before, after] = start.split('|');
  for (const key of keys) {
    const typed = typeSign(before, after, key, inCode);
    if (!typed) before += key;
    else if ('over' in typed) { before += after.slice(0, typed.over); after = after.slice(typed.over); }
    else { before += typed.insert.slice(0, typed.caret); after = typed.insert.slice(typed.caret) + after.slice(typed.drop ?? 0); }
  }
  return `${before}|${after}`;
}

describe('typing signs in a note', () => {
  it('closes brackets and styles', () => {
    expect(type('|', '(')).toBe('(|)');
    expect(type('|', '**')).toBe('**|**');
    expect(type('so |', '*')).toBe('so *|*');
    expect(type('|', '***')).toBe('***|***');
    expect(type('|', '~~')).toBe('~~|~~');
    expect(type('|', '`')).toBe('`|`');
    expect(type('|', '```')).toBe('```|\n```');
  });

  it('gives the same text when every sign is typed by hand', () => {
    for (const text of [
      '**bold** and *thin* and _this_', '***both***', '~~no~~ `code` (a [b] {c})', '[site](https://a.b/c_d) after', '- [ ] task', '- [x] **task**',
      '* item', '2 * 3 * 4', 'snake_case_name', 'a*b*c', ':( and ;(', '1) first', '**bold *both***', '__strong__', '(**a**)', '---',
    ]) expect(type('|', text)).toBe(`${text}|`);
  });

  it('keeps out of the way', () => {
    expect(type('|word', '(')).toBe('(|word');
    expect(type('|word', '**')).toBe('**|word');
    expect(type('word|', '*')).toBe('word*|');
    expect(type('|', '*_~`', true)).toBe('*_~`|');
  });

  it('knows what is empty and what can be left', () => {
    expect([emptyPair('(', ')'), emptyPair('**', '**'), emptyPair('**a', '**'), emptyPair('a', '')]).toEqual([true, true, false, false]);
    expect([closersAhead('**a', '**'), closersAhead('[a](b', ')'), closersAhead('a', ')'), closersAhead('**a', ' **')]).toEqual([2, 1, 0, 0]);
  });
});
