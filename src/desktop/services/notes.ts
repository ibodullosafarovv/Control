import type { Note, NoteFolder } from '../types';
import { plainLine } from './noteMarkdown';

/**
 * Keep only well-formed note folders from unknown input (old backups, hand
 * edits). Dedupes by id, preserving first-seen order.
 */
export function sanitizeNoteFoldersInput(raw: unknown): NoteFolder[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: NoteFolder[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id || seen.has(rec.id)) continue;
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
    seen.add(rec.id);
    out.push({
      id: rec.id,
      name: rec.name.trim(),
      ...(typeof rec.modeId === 'string' && rec.modeId ? { modeId: rec.modeId } : {}),
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

/** Notes in a folder that say every word looked for, pinned ones first, then the newest. */
export function findNotes(notes: Note[], folderId: string, query: string): Note[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return notes
    .filter(note => {
      if (folderId && note.folderId !== folderId) return false;
      const text = words.length ? note.content.toLowerCase() : '';
      return words.every(word => text.includes(word));
    })
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
}

/** The first line is the title. Putting the two back together gives exactly the same text. */
export function splitNote(content: string): { title: string; body: string } {
  const end = content.indexOf('\n');
  return end < 0 ? { title: content, body: '' } : { title: content.slice(0, end), body: content.slice(end + 1) };
}

export function joinNote(title: string, body: string): string {
  return body ? `${title}\n${body}` : title;
}

/** A name and a glimpse of the rest, for the list. */
export function noteSummary(note: Note): { title: string; snippet: string } {
  // A note can be a megabyte long; its row never shows more than the start.
  const text = note.content.slice(0, 2000).trimStart();
  const { title, body } = splitNote(text);
  return { title: plainLine(title).trim().slice(0, 200), snippet: body.split('\n').map(plainLine).join(' ').replace(/\s+/g, ' ').trim().slice(0, 160) };
}

/** Drop folder assignments that point at folders which no longer exist. */
export function dropOrphanNoteFolderIds(notes: Note[], folders: NoteFolder[]): Note[] {
  const folderIds = new Set(folders.map((f) => f.id));
  return notes.map((n) =>
    n.folderId && !folderIds.has(n.folderId) ? { ...n, folderId: undefined } : n
  );
}

const yaml = (value: string | undefined): string =>
  value === undefined ? 'null' : JSON.stringify(value);

/**
 * Render a note as Obsidian markdown: YAML frontmatter carrying the full
 * origin (task, mode, folder) plus the body. Control is the source of truth
 * for the body; the frontmatter is what makes notes attributable in the vault.
 */
export function buildNoteMarkdown(note: Note, folderName?: string): string {
  const frontmatter = [
    '---',
    `id: ${JSON.stringify(note.id)}`,
    'type: control/note',
    `created: ${JSON.stringify(note.createdAt)}`,
    `updated: ${JSON.stringify(note.updatedAt)}`,
    `task: ${yaml(note.taskTitle)}`,
    `task_id: ${yaml(note.taskId)}`,
    `mode: ${yaml(note.modeName)}`,
    `mode_id: ${yaml(note.modeId)}`,
    `folder: ${yaml(folderName)}`,
    'tags:',
    '  - control/note',
    ...(note.modeName ? [`  - mode/${note.modeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`] : []),
    '---',
  ].join('\n');
  return `${frontmatter}\n\n${note.content.trim()}\n`;
}

/** Stable Obsidian filename from the note's first line, disambiguated by id. */
export function noteFileName(note: Note): string {
  const firstLine = (note.content.split('\n')[0] || '').trim();
  const base = firstLine
    .replace(/[\\/:*?"<>|#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'note';
  return `${base}-${note.id.slice(-6).replace(/[^a-z0-9_-]/gi, '-')}.md`;
}
