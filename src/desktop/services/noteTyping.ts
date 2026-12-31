/** What typing one sign does: step over the one that is there, or put this in with the caret at `caret`. */
export type Typed = { over: number } | { insert: string; caret: number; drop?: number };

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const STYLES = '*_~';
const OPENS = /^$|[\s([{"'«„“*_~—–-]/;
/** A closing sign is only added where it would not land in front of a word. */
const FREE = /^$|[\s)\]}*_~"'»”.,;:!?…]/;

const count = (text: string, sign: string) => text.split(sign).length - 1;

/** How many of the same sign stand right before and after the caret, and whether they still wait for words. */
function around(before: string, after: string, sign: string) {
  let left = 0;
  let right = 0;
  while (before[before.length - 1 - left] === sign) left++;
  while (after[right] === sign) right++;
  return { left, right, opens: OPENS.test(before[before.length - 1 - left] ?? '') };
}

/** A pair of style signs with nothing in it yet, as its length on one side. */
export function emptyStyle(before: string, after: string): number {
  const sign = before.at(-1) ?? '';
  if (!sign || !STYLES.includes(sign)) return 0;
  const { left, right, opens } = around(before, after, sign);
  return opens && left === right ? left : 0;
}

export function typeSign(before: string, after: string, sign: string, inCode: boolean): Typed | null {
  const previous = before.at(-1) ?? '';
  const next = after[0] ?? '';
  if (sign === ' ') {
    // "2 * 3" was never meant to be a style.
    const empty = emptyStyle(before, after);
    return empty ? { insert: ' ', caret: 1, drop: empty } : null;
  }
  const opener = Object.keys(PAIRS).find(key => PAIRS[key] === sign);
  if (opener) return next === sign && count(before, opener) > count(before, sign) ? { over: 1 } : null;
  if (PAIRS[sign]) {
    // A sad face is not a bracket.
    if ((sign === '(' && /[:;]/.test(previous)) || !(FREE.test(next) || next === '`')) return null;
    return { insert: sign + PAIRS[sign], caret: 1 };
  }
  if (sign === '`') {
    if (next === '`') return { over: 1 };
    if (inCode) return null;
    if (before === '``' && !after) return { insert: '`\n```', caret: 1 };
    return OPENS.test(previous) && FREE.test(next) ? { insert: '``', caret: 1 } : null;
  }
  if (!STYLES.includes(sign) || inCode) return null;
  const { left, right, opens } = around(before, after, sign);
  if (!opens) return right ? { over: 1 } : null;
  if (left && left === right) return left < (sign === '~' ? 2 : 3) ? { insert: sign + sign, caret: 1 } : null;
  if (right || !FREE.test(next)) return null;
  if (left === 1) return { insert: sign.repeat(3), caret: 1 };
  // One "~" means nothing, and a "*" that starts a line may become a list.
  if (left || sign === '~' || (sign === '*' && !before.trim())) return null;
  return { insert: sign + sign, caret: 1 };
}

/** How many closing signs after the caret were only waiting to be left. */
export function closersAhead(before: string, after: string): number {
  const closers = /^[*_~`)\]}]+/.exec(after)?.[0] ?? '';
  const known = [...closers].every(sign => before.includes(Object.keys(PAIRS).find(key => PAIRS[key] === sign) ?? sign));
  return known ? closers.length : 0;
}

/** Whether Backspace takes both halves of an empty pair. */
export function emptyPair(before: string, after: string): boolean {
  const previous = before.at(-1) ?? '';
  return !!after && (PAIRS[previous] === after[0] || (previous === '`' && after[0] === '`' && before.at(-2) !== '`') || !!emptyStyle(before, after));
}

/** What a selection is put between. */
export const closing = (sign: string): string | null => PAIRS[sign] ?? (sign && `${STYLES}\``.includes(sign) ? sign : null);
