import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), 'src/desktop');
const components = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.tsx'));

/** The opening tag of every button, with braces and quotes respected. */
function buttonTags(source: string): string[] {
  return [...source.matchAll(/<(?:button|summary)\b/g)].map(match => {
    let depth = 0;
    let quote = '';
    let end = match.index + match[0].length;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (quote) { if (char === quote) quote = ''; }
      else if (depth === 0 && (char === '"' || char === "'")) quote = char;
      else if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) break;
    }
    return source.slice(match.index, end);
  });
}

describe('button feedback', () => {
  it('comes from the shared rule, not from one-off styles', () => {
    const own = components.flatMap(file => buttonTags(readFileSync(join(root, file), 'utf8'))
      .flatMap(tag => tag.match(/(?<![\w-])(?:hover:(?:bg|opacity|scale|brightness)|active:scale)-[^\s"'`]+/g) ?? [])
      .map(style => `${file}: ${style}`));
    expect(own).toEqual([]);
  });

  it('defines one hover and one press strength', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8');
    expect(css.match(/--button-hover: /g)).toHaveLength(1);
    expect(css.match(/--button-press: /g)).toHaveLength(1);
  });

  it('covers the controls that are not buttons', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8');
    for (const state of ['hover', 'active']) {
      expect(css).toContain(`input:is([type="checkbox"], [type="radio"], [type="color"]):enabled:${state}`);
    }
    expect(css).toMatch(/\.focus-heatmap-day:active \{/);
    expect(css).toMatch(/\[role="option"\], \.feedback-attachment\):active \{/);
    const ring = readFileSync(join(root, 'components/DayRing.css'), 'utf8');
    expect(ring).toContain('.day-ring-block.is-mine:hover > .day-ring-fill');
    expect(ring).toContain('.day-ring-block.is-mine:active > .day-ring-fill');
  });
});
