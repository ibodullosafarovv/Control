import { describe, expect, it } from 'vitest';
import { isRule, lineMark, linkAddress, nextMark, plainLine } from '../src/desktop/services/noteMarkdown';
import { noteSummary } from '../src/desktop/services/notes';
import { contracts } from '../services/electron/ipcContracts';

const next = (line: string) => nextMark(line, lineMark(line)!);

describe('line marks', () => {
  it('knows headings, lists, tasks and quotes', () => {
    expect(lineMark('## Plan')).toMatchObject({ end: 3, heading: 2 });
    expect(lineMark('- milk')).toMatchObject({ end: 2, depth: 0, list: { marker: '-' } });
    expect(lineMark('\t- [x] milk')).toMatchObject({ end: 7, depth: 1, list: { done: true } });
    expect(lineMark('    12. milk')).toMatchObject({ end: 8, depth: 2, list: { marker: '12.' } });
    expect(lineMark('> # said')).toMatchObject({ end: 4, quote: 1, heading: 1 });
  });

  it('leaves ordinary text alone', () => {
    for (const line of ['', '#tag', '#', '-5 degrees', '**bold**', '3.14', '- - -', '---']) expect(lineMark(line)).toBeNull();
    expect([isRule('---'), isRule('* * *'), isRule('--')]).toEqual([true, true, false]);
  });

  it('continues a list', () => {
    expect(next('- milk')).toBe('- ');
    expect(next('  9. milk')).toBe('  10. ');
    expect(next('- [x] milk')).toBe('- [ ] ');
    expect(next('> said')).toBe('> ');
    expect(next('# Title')).toBe('');
  });
});

describe('plain text', () => {
  it('takes the signs off', () => {
    expect(plainLine('- [ ] Buy **good** [tea](https://a.b) and `milk`')).toBe('Buy good tea and milk');
    expect(plainLine('*one* and _two_, ~~three~~')).toBe('one and two, three');
    expect(plainLine('snake_case_name, 2 * 3 * 4, a*b*c')).toBe('snake_case_name, 2 * 3 * 4, a*b*c');
  });

  it('is what the list of notes shows', () => {
    expect(noteSummary({ id: 'n', content: '# Trip\n## Pack\n- **socks**\n---\n```js\n1. go\n```', createdAt: '', updatedAt: '' }))
      .toEqual({ title: 'Trip', snippet: 'Pack socks go' });
  });
});

describe('links', () => {
  it('opens only web and mail addresses', () => {
    expect(linkAddress('https://a.b/c')).toBe('https://a.b/c');
    expect(linkAddress('www.a.b')).toBe('https://www.a.b/');
    expect(linkAddress('me@a.b')).toBe('mailto:me@a.b');
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'control://note', 'notes.md', '']) {
      expect(linkAddress(bad)).toBeNull();
      expect(contracts['control:openLink'].accepts([bad])).toBe(false);
    }
    expect(contracts['control:openLink'].accepts(['https://a.b/c'])).toBe(true);
    expect(contracts['control:openLink'].accepts([`https://a.b/${'x'.repeat(5000)}`])).toBe(false);
  });
});
