import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const picked = vi.hoisted(() => ({ vault: '' }));
vi.mock('electron', () => ({
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [picked.vault] }) },
  BrowserWindow: class {}, shell: {},
}));

import { obsidianManager } from '../services/electron/obsidian';
import { deleteTasksFromData } from '../src/desktop/services/googleTaskData';
import { restoreTask } from '../src/desktop/services/undoDelete';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import type { ControlAppData, ObsidianConfig, TaskItem } from '../src/desktop/types';

const task = (id: string, title = id, extra: Partial<TaskItem> = {}): TaskItem =>
  ({ id, title, completed: false, order: 0, createdAt: '2026-12-01T09:00:00.000Z', ...extra });
let config: ObsidianConfig;
let tasksDir: string;
beforeEach(async () => {
  picked.vault = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'control-vault-')));
  await obsidianManager.selectDirectory(null);
  config = { enabled: true, vaultPath: picked.vault, folderName: '', syncFormat: 'individual', autoSync: true, includeCompleted: true };
  tasksDir = path.join(picked.vault, 'Control', 'Tasks');
});
afterEach(() => fs.rmSync(picked.vault, { recursive: true, force: true }));
const sync = (tasks: TaskItem[], deleted: string[] = [], over: Partial<ObsidianConfig> = {}) =>
  obsidianManager.syncTasks(tasks, [], { ...config, ...over }, deleted);
const notes = (dir = tasksDir) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith('.md')).sort() : [];
const archive = () => path.join(tasksDir, 'Archive');
const write = (name: string) => {
  const file = path.join(tasksDir, name);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/## Notes\n[^]*/, '## Notes\nMy own words\n'));
};

describe('the Obsidian note of a deleted task', () => {
  it('moves to the archive with everything written in it, and is not imported again', async () => {
    await sync([task('a', 'Essay'), task('b', 'Maths')]);
    write('Essay.md');
    const result = await sync([task('b', 'Maths')], ['a']);
    expect(result).toMatchObject({ success: true, archivedIds: ['a'] });
    expect(notes()).toEqual(['Maths.md']);
    expect(fs.readFileSync(path.join(archive(), 'Essay.md'), 'utf8')).toContain('My own words');
    expect((await obsidianManager.readTasks(config)).tasks.map(item => item.id)).toEqual(['b']);
  });

  it('leaves every note alone that was not deleted in Control', async () => {
    await sync([task('a', 'Essay'), task('b', 'Maths')]);
    fs.writeFileSync(path.join(tasksDir, 'Mine.md'), '# Mine\n- [ ] something\n');
    // A task that is only missing, for example after a recovery, was not deleted.
    await sync([task('b', 'Maths')]);
    expect(notes()).toEqual(['Essay.md', 'Maths.md', 'Mine.md']);
    // A task that exists is never archived, even if it is still queued.
    await sync([task('a', 'Essay'), task('b', 'Maths')], ['a']);
    expect(notes()).toEqual(['Essay.md', 'Maths.md', 'Mine.md']);
    expect(notes(archive())).toEqual([]);
  });

  it('comes back with its text when the deletion is undone', async () => {
    await sync([task('a', 'Essay')]);
    write('Essay.md');
    await sync([], ['a']);
    await sync([task('a', 'Essay')]);
    expect(notes()).toEqual(['Essay.md']);
    expect(notes(archive())).toEqual([]);
    expect(fs.readFileSync(path.join(tasksDir, 'Essay.md'), 'utf8')).toContain('My own words');
  });

  it('never replaces an archived note or loses one to a new task with the same name', async () => {
    for (const id of ['a', 'b']) {
      await sync([task(id, 'Essay')]);
      write('Essay.md');
      await sync([task('next', 'Essay')], [id]);
      await sync([], ['next']);
    }
    expect(notes(archive())).toEqual(['Essay 2.md', 'Essay 3.md', 'Essay.md']);
    const kept = notes(archive()).filter(name => fs.readFileSync(path.join(archive(), name), 'utf8').includes('My own words'));
    expect(kept).toHaveLength(2);
  });

  it('also archives leftovers of a renamed task, and works for the single-note format', async () => {
    await sync([task('a', 'Old name')]);
    // Older versions left the old note behind.
    fs.copyFileSync(path.join(tasksDir, 'Old name.md'), path.join(tasksDir, 'New name.md'));
    expect(notes()).toEqual(['New name.md', 'Old name.md']);
    await sync([], ['a'], { syncFormat: 'consolidated' });
    expect(notes(archive())).toEqual(['New name.md', 'Old name.md']);
  });

  it.skipIf(process.platform === 'win32')('refuses an archive folder that points somewhere else', async () => {
    await sync([task('a', 'Essay')]);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'control-outside-'));
    fs.symlinkSync(outside, archive());
    expect((await sync([], ['a'])).success).toBe(false);
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(notes()).toEqual(['Essay.md']);
    fs.rmSync(outside, { recursive: true });
  });
});

describe('remembering what to archive', () => {
  const data = (enabled: boolean): ControlAppData => ({
    ...structuredClone(INITIAL_APP_DATA),
    tasks: [task('a'), task('g', 'g', { googleTask: { accountId: 'x', listId: 'l', remoteId: 'r' } }), task('b')],
    settings: { ...structuredClone(INITIAL_APP_DATA.settings), obsidian: { ...config, enabled } },
  });

  it('is saved with the deletion, only with Obsidian on and never for Google tasks', () => {
    expect(deleteTasksFromData(data(true), item => item.id !== 'b').obsidianNoteArchive).toEqual(['a']);
    expect(deleteTasksFromData(data(false), () => true).obsidianNoteArchive).toBeUndefined();
  });

  it('is forgotten when the deletion is undone', () => {
    const before = data(true);
    const after = deleteTasksFromData(before, item => item.id === 'a');
    expect(restoreTask(after, before, after, 'a').data).toMatchObject({ obsidianNoteArchive: [], tasks: before.tasks });
  });
});
