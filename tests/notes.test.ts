import { describe, expect, it } from 'vitest';
import {
  buildNoteMarkdown,
  dropOrphanNoteFolderIds,
  findNotes,
  joinNote,
  noteFileName,
  noteSummary,
  sanitizeNoteFoldersInput,
  splitNote,
} from '../src/desktop/services/notes';
import type { Note, NoteFolder } from '../src/desktop/types';

function note(id: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    content: `Body of ${id}`,
    createdAt: '2026-10-14T10:00:00.000Z',
    updatedAt: `2026-10-14T10:00:00.000Z`,
    ...extra,
  };
}

function folder(id: string, name: string, modeId?: string): NoteFolder {
  return { id, name, createdAt: '2026-10-14T00:00:00.000Z', ...(modeId ? { modeId } : {}) };
}

describe('sanitizeNoteFoldersInput', () => {
  it('returns [] for non-array input and drops malformed entries', () => {
    expect(sanitizeNoteFoldersInput(undefined)).toEqual([]);
    const out = sanitizeNoteFoldersInput([
      folder('a', '  English  ', 'mode-1'),
      { id: '', name: 'x' },
      { id: 'b' },
      folder('a', 'dup'),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'a', name: 'English', modeId: 'mode-1' });
  });
});

describe('findNotes', () => {
  const notes = [
    note('old', { content: 'Chain rule\nPractice integrals', folderId: 'f1', updatedAt: '2026-10-14T09:00:00.000Z' }),
    note('new', { content: 'Essay\nThe chain of events', updatedAt: '2026-10-14T11:00:00.000Z' }),
    note('pinned', { content: 'Books', folderId: 'f1', pinned: true, updatedAt: '2026-10-14T08:00:00.000Z' }),
  ];
  const ids = (folderId: string, query: string) => findNotes(notes, folderId, query).map(item => item.id);

  it('puts pinned notes first, then the newest', () => {
    expect(ids('', '')).toEqual(['pinned', 'new', 'old']);
    expect(ids('f1', '')).toEqual(['pinned', 'old']);
  });

  it('looks for every word in titles and text', () => {
    expect(ids('', ' CHAIN ')).toEqual(['new', 'old']);
    expect(ids('', 'integrals chain')).toEqual(['old']);
    expect(ids('f1', 'essay')).toEqual([]);
  });
});

describe('the title and the text of a note', () => {
  it('goes back together without changing anything', () => {
    for (const content of ['', 'Title', 'Title\nText', '\nText', 'Title\n\n  Text\n', '\n\n']) {
      const { title, body } = splitNote(content);
      expect(joinNote(title, body)).toBe(content);
    }
  });

  it('shows a short row for a long note', () => {
    expect(noteSummary(note('n', { content: '\n Title \na\nb  c' }))).toEqual({ title: 'Title', snippet: 'a b c' });
    expect(noteSummary(note('n', { content: `T\n${'x'.repeat(500_000)}` })).snippet).toHaveLength(160);
  });
});

describe('dropOrphanNoteFolderIds', () => {
  it('clears assignments to missing folders', () => {
    const out = dropOrphanNoteFolderIds(
      [note('a', { folderId: 'f1' }), note('b', { folderId: 'gone' })],
      [folder('f1', 'Math')]
    );
    expect(out[0].folderId).toBe('f1');
    expect(out[1].folderId).toBeUndefined();
  });
});

describe('buildNoteMarkdown', () => {
  it('carries the full origin in YAML frontmatter', () => {
    const md = buildNoteMarkdown(
      note('note-abc123', {
        content: 'Remember the chain rule.',
        taskId: 'task-1',
        taskTitle: 'Do 25 integrals',
        modeId: 'mode-math',
        modeName: '25 English',
      }),
      'Math'
    );
    expect(md).toContain('---');
    expect(md).toContain('type: control/note');
    expect(md).toContain('task: "Do 25 integrals"');
    expect(md).toContain('task_id: "task-1"');
    expect(md).toContain('mode: "25 English"');
    expect(md).toContain('mode_id: "mode-math"');
    expect(md).toContain('folder: "Math"');
    expect(md).toContain('- control/note');
    expect(md).toContain('- mode/25-english');
    expect(md).toContain('Remember the chain rule.');
  });

  it('nulls missing origin fields', () => {
    const md = buildNoteMarkdown(note('x'));
    expect(md).toContain('task: null');
    expect(md).toContain('mode: null');
    expect(md).toContain('folder: null');
  });
});

describe('noteFileName', () => {
  it('builds a stable name from the first line plus id suffix', () => {
    expect(noteFileName(note('note-abc123', { content: 'Chain rule\nsecond line' }))).toBe(
      'Chain rule-abc123.md'
    );
    expect(noteFileName(note('note-xyz', { content: '' }))).toBe('note-te-xyz.md');
  });
});
