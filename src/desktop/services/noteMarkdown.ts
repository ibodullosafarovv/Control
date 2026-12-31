/** What the start of a line says it is. `end` is where its own words begin. */
export interface LineMark {
  end: number;
  quote: number;
  heading: number;
  /** How far a list line is set in. */
  depth: number;
  list?: { start: number; marker: string; done?: boolean };
}

const RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const QUOTE = /^(?: {0,3}> ?)+/;
const HEADING = /^ {0,3}(#{1,6}) /;
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)]) (?:\[([ xX])\] )?/;

export const isRule = (line: string): boolean => RULE.test(line);

export function lineMark(line: string): LineMark | null {
  if (isRule(line)) return null;
  const quoted = QUOTE.exec(line)?.[0] ?? '';
  const rest = line.slice(quoted.length);
  const quote = quoted.split('>').length - 1;
  const heading = HEADING.exec(rest);
  if (heading) return { end: quoted.length + heading[0].length, quote, heading: heading[1].length, depth: 0 };
  const list = LIST.exec(rest);
  if (list) {
    const [all, indent, marker, box] = list;
    const tabs = indent.split('\t').length - 1;
    return {
      end: quoted.length + all.length, quote, heading: 0,
      depth: Math.min(8, tabs + Math.floor((indent.length - tabs) / 2)),
      list: { start: quoted.length + indent.length, marker, ...(box === undefined ? {} : { done: box !== ' ' }) },
    };
  }
  return quote ? { end: quoted.length, quote, heading: 0, depth: 0 } : null;
}

/** The mark for the line after this one: the same list or quote, a number higher and not done yet. */
export function nextMark(line: string, mark: LineMark): string {
  if (!mark.list) return mark.quote ? line.slice(0, mark.end) : '';
  const { start, marker, done } = mark.list;
  const number = parseInt(marker, 10);
  return `${line.slice(0, start)}${Number.isNaN(number) ? marker : `${number + 1}${marker.slice(-1)}`} ${done === undefined ? '' : '[ ] '}`;
}

/** The words of a line without the signs that style them. */
export function plainLine(line: string): string {
  if (isRule(line) || /^\s*(?:```|~~~)/.test(line)) return '';
  return line.slice(lineMark(line)?.end ?? 0)
    .replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])([*_])(?=\S)([^*_]*[^\s*_])\2(?![\w*])/g, '$1$3');
}

/** The address a link leads to, when it is one a browser or mail app opens. */
export function linkAddress(text: string): string | null {
  const wanted = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : /^[^\s/@]+@[^\s/@]+$/.test(text) ? `mailto:${text}` : /^www\./i.test(text) ? `https://${text}` : '';
  try {
    const url = new URL(wanted);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
