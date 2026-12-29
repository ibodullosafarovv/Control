/** The text of one Obsidian task note. Control changes only the lines it wrote itself. */

export const CHECKBOX_RE = /^(\s*[-*]\s+)\[( |x|X)\]\s*(.*)$/;
const DETAILS_HEADING = '## Control Details';
const DETAIL_RE = /^- \*\*(?:Mode|Interval|Status|Created|Completed At|Source)\*\*:/;
const DONE_DATE_RE = /\s+✅\uFE0F?\s*\d{4}-\d{2}-\d{2}/u;

// What the Obsidian Tasks plugin puts after a task: dates, priority, repetition, ids and block links.
const MARK = '(?:(?:📅|⏳|🛫|➕|✅|❌)\\uFE0F?\\s*\\d{4}-\\d{2}-\\d{2}|(?:🔺|⏫|🔼|🔽|⏬)\\uFE0F?' +
  '|🔁\\uFE0F?\\s*every [a-z0-9, ]*[a-z0-9]|(?:🆔|⛔|🏁)\\uFE0F?\\s*[\\w,-]+|\\^[\\w-]+)';
const TRAILING_MARKS_RE = new RegExp(`(?:\\s+${MARK})+\\s*$`, 'iu');

export interface TaskNote {
  id: string;
  title: string;
  completed: boolean;
  /** Missing when the task has no mode. */
  modeName?: string;
  modeTag: string;
  createdAt: string;
  completedAt?: string;
  order: number;
  /** The lines under "Control Details". */
  details: string[];
}

const plainLines = (raw: string) => raw.replace(/\r\n/g, '\n').split('\n');

// Minimal local reader (avoids a circular import with plannerMarkdown.ts).
export function readFrontmatter(raw: string): { data: Record<string, string>; body: string } {
  const data: Record<string, string> = Object.create(null);
  const lines = plainLines(raw);
  if (!raw.startsWith('---')) return { data, body: lines.join('\n') };
  let i = 1;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') {
      i++;
      break;
    }
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (value.startsWith('"')) {
      try {
        const decoded: unknown = JSON.parse(value);
        if (typeof decoded !== 'string') continue;
        value = decoded;
      } catch {
        value = value.replace(/^"|"$/g, '');
      }
    }
    data[key] = value;
  }
  return { data, body: lines.slice(i).join('\n') };
}

/** Separate a task's name from the #task tag and the marks of the Tasks plugin. */
export function splitTaskText(text: string): { before: string; title: string; after: string } {
  const marks = TRAILING_MARKS_RE.exec(text)?.[0] ?? '';
  const rest = text.slice(0, text.length - marks.length);
  const tagged = /^(.*?)(\s+#task\s*)$/i.exec(rest);
  if (tagged) return { before: '', title: tagged[1].trim(), after: tagged[2] + marks };
  const leading = /^(#task\s+)(.*)$/i.exec(rest);
  return { before: leading?.[1] ?? '', title: (leading?.[2] ?? rest).trim(), after: marks };
}

const properties = (note: TaskNote): Record<string, string> => ({
  id: JSON.stringify(note.id),
  title: JSON.stringify(note.title),
  status: note.completed ? 'completed' : 'pending',
  mode: JSON.stringify(note.modeName ?? 'Control'),
  created_at: JSON.stringify(note.createdAt),
  completed_at: note.completedAt ? JSON.stringify(note.completedAt) : 'null',
  order: String(note.order),
});

const tagLines = (note: TaskNote, own: string[] = []) => [
  'tags:', '  - control/task', `  - ${note.completed ? 'control/completed' : 'control/pending'}`,
  `  - mode/${note.modeTag}`, ...own.map(tag => `  - ${tag}`),
];

export function newTaskNote(note: TaskNote): string {
  return [
    '---',
    ...Object.entries(properties(note)).map(([key, value]) => `${key}: ${value}`),
    ...tagLines(note),
    '---',
    '',
    `# ${note.title}`,
    '',
    `- [${note.completed ? 'x' : ' '}] ${note.title} #task`,
    '',
    DETAILS_HEADING,
    ...note.details,
    '',
    '## Notes',
    '<!-- Write your thoughts or task notes here in Obsidian -->',
    '',
  ].join('\n');
}

/** A property together with the indented or listed lines that belong to it. */
function propertyRange(lines: string[], key: string): { start: number; end: number } | undefined {
  const start = lines.findIndex(line => line.startsWith(`${key}:`));
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < lines.length && /^(?:\s+\S|- )/.test(lines[end])) end++;
  return { start, end };
}

function updateProperties(lines: string[], note: TaskNote, owned: boolean, hasCheckbox: boolean): string[] {
  const next = [...lines];
  for (const [key, value] of Object.entries(properties(note))) {
    const range = propertyRange(next, key);
    // In a note the person made, only the id is Control's. A mode is kept
    // current if they chose one, and the name and status if no checkbox shows them.
    if (!owned && key !== 'id' && !(key === 'mode' && range && note.modeName) && !((key === 'status' || key === 'title') && !hasCheckbox)) continue;
    if (range) next.splice(range.start, range.end - range.start, `${key}: ${value}`);
    else next.push(`${key}: ${value}`);
  }
  if (!owned) return next;
  const range = propertyRange(next, 'tags');
  if (!range) return [...next, ...tagLines(note)];
  const inline = next[range.start].slice('tags:'.length).trim().replace(/^\[|\]$/g, '').split(',');
  const listed = next.slice(range.start + 1, range.end).map(line => line.replace(/^\s*-\s+/, ''));
  const own = [...inline, ...listed].map(tag => tag.trim())
    .filter(tag => tag && !/^["']?(?:control\/(?:task|pending|completed)|mode\/.*)["']?$/.test(tag));
  next.splice(range.start, range.end - range.start, ...tagLines(note, own));
  return next;
}

/** The same note with the task's present state. Everything the person wrote stays. */
export function updateTaskNote(raw: string, note: TaskNote): string {
  const lines = plainLines(raw);
  const close = lines[0].trim() === '---' ? lines.findIndex((line, i) => i > 0 && line.trim() === '---') : -1;
  const head = close > 0 ? lines.slice(1, close) : [];
  const body = close > 0 ? lines.slice(close + 1) : lines;
  const owned = head.some(line => /^\s*-\s+["']?control\/task["']?\s*$/.test(line) || /^tags:.*\bcontrol\/task\b/.test(line));
  const oldTitle = readFrontmatter(raw).data.title;

  const box = body.findIndex(line => CHECKBOX_RE.test(line));
  if (box >= 0) {
    const [, bullet, tick, text] = CHECKBOX_RE.exec(body[box])!;
    const parts = splitTaskText(text);
    const done = tick !== ' ';
    if (parts.title !== note.title || done !== note.completed) {
      const after = note.completed ? parts.after : parts.after.replace(DONE_DATE_RE, '');
      body[box] = `${bullet}[${note.completed ? 'x' : ' '}] ${parts.before}${note.title}${after}`;
    }
  }
  if (owned) {
    const heading = body.findIndex(line => line.trimEnd() === `# ${oldTitle}`);
    if (heading >= 0) body[heading] = `# ${note.title}`;
    const details = body.findIndex(line => line.trimEnd() === DETAILS_HEADING);
    if (details >= 0) {
      let end = body.findIndex((line, i) => i > details && /^#{1,2} /.test(line));
      if (end < 0) end = body.length;
      const own = body.slice(details + 1, end).filter(line => !DETAIL_RE.test(line)).join('\n').replace(/^\n+|\s+$/g, '');
      body.splice(details + 1, end - details - 1, ...note.details, '', ...(own ? [own, ''] : []));
    }
  }
  const next = ['---', ...updateProperties(head, note, owned, box >= 0), '---', ...body].join('\n');
  return raw.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next;
}
