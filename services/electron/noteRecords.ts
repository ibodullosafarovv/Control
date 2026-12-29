import { createHash } from 'crypto';
import { dataPath } from './platform';
import { atomicText, readText } from './safeFiles';

// What each task note held when Control last wrote or read it. A note that still
// holds the same is not newer than the app, so it must not overwrite a task.
const recordFile = () => dataPath('vault-notes.json');
const digest = (content: string) => createHash('sha256').update(content).digest('base64');

export type NoteRecords = Record<string, string>;

export function readNoteRecords(dir: string): NoteRecords {
  try {
    const saved = JSON.parse(readText(recordFile(), 16_777_216)) as { dir?: unknown; notes?: unknown };
    if (saved.dir === dir && saved.notes && typeof saved.notes === 'object') {
      return Object.assign(Object.create(null), saved.notes) as NoteRecords;
    }
  } catch { /* Nothing recorded yet. */ }
  return Object.create(null) as NoteRecords;
}

/** Undefined when nothing is known about the note. */
export function isSameNote(records: NoteRecords, name: string, content: string): boolean | undefined {
  return records[name] === undefined ? undefined : records[name] === digest(content);
}

/** `kept` holds the records of notes that were left alone, such as the old note of a renamed task. */
export function saveNoteRecords(dir: string, contents: Map<string, string>, kept: NoteRecords = {}): void {
  const notes = { ...kept };
  for (const [name, content] of contents) notes[name] = digest(content);
  const next = JSON.stringify({ dir, notes });
  try {
    try { if (readText(recordFile(), 16_777_216) === next) return; } catch { /* Not written yet. */ }
    atomicText(recordFile(), next);
  } catch (error) { console.warn('Could not record the Obsidian notes:', error); }
}
