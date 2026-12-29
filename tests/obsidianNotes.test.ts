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
import { splitTaskText } from '../services/electron/taskNote';
import { applyImport } from '../src/desktop/features/obsidian/applyImport';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { obsidianService } from '../src/desktop/services/obsidian';
import { restoreTask } from '../src/desktop/services/undoDelete';
import type { ControlAppData, ObsidianConfig, ScheduleBlock, StudyMode, TaskItem } from '../src/desktop/types';

const task = (id: string, title: string, extra: Partial<TaskItem> = {}): TaskItem =>
  ({ id, title, completed: false, order: 0, createdAt: '2026-12-01T09:00:00.000Z', ...extra });
const vaults: string[] = [];
const choose = async (): Promise<ObsidianConfig> => {
  picked.vault = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'control-notes-')));
  vaults.push(picked.vault);
  await obsidianManager.selectDirectory(null);
  return { enabled: true, vaultPath: picked.vault, folderName: '', syncFormat: 'both', autoSync: true, includeCompleted: true };
};
let config: ObsidianConfig;
beforeEach(async () => {
  vi.stubGlobal('window', { controlAPI: {
    syncTasksToObsidian: (tasks: TaskItem[], modes: StudyMode[], c: ObsidianConfig, deleted: string[]) => obsidianManager.syncTasks(tasks, modes, c, deleted),
    readTasksFromObsidian: (c: ObsidianConfig) => obsidianManager.readTasks(c),
  } });
  config = await choose();
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const vault of vaults.splice(0)) fs.rmSync(vault, { recursive: true, force: true });
});
const at = (name: string, c = config) => path.join(c.vaultPath, 'Control', 'Tasks', name);
const read = (name: string, c = config) => fs.readFileSync(at(name, c), 'utf8');
const edit = (name: string, change: (text: string) => string) => fs.writeFileSync(at(name), change(read(name)));
const names = (c = config) => fs.readdirSync(at('', c)).filter(name => name.endsWith('.md') && name !== 'Control Tasks.md').sort();
const idOf = (name: string) => /^id: "?([^"\n]+)/m.exec(read(name))?.[1];
const workspace = (tasks: TaskItem[], extra: Partial<ControlAppData> = {}): ControlAppData => ({
  ...structuredClone(INITIAL_APP_DATA), tasks, plans: {},
  settings: { ...structuredClone(INITIAL_APP_DATA.settings), obsidian: config }, ...extra,
});
const send = async (tasks: TaskItem[], c = config) => expect((await obsidianService.syncTasks(tasks, [], c)).success).toBe(true);
const bring = async (data: ControlAppData, c = config) => {
  const result = await obsidianService.readTasks(c);
  return applyImport(data, result, obsidianService.getLastExportedIds(result.folder));
};

describe('tasks are only deleted when their note was', () => {
  const both = [task('a', 'Essay'), task('b', 'Maths')];

  it('and not because another folder was chosen', async () => {
    await send(both);
    const result = await bring(workspace(both), await choose());
    expect(result.data.tasks).toEqual(both);
    expect(result.removed).toEqual([]);
  });

  it('and not because the folder is gone or a note is still in iCloud', async () => {
    await send(both);
    fs.renameSync(at('Essay.md'), at('.Essay.md.icloud'));
    expect((await bring(workspace(both))).data.tasks).toEqual(both);
    // The missing note is not written again beside the one that is on its way.
    await send(both);
    expect(names()).toEqual(['Maths.md']);
    fs.rmSync(at(''), { recursive: true });
    expect((await bring(workspace(both))).data.tasks).toEqual(both);
  });

  it.skipIf(process.platform === 'win32')('and not because a note could not be read', async () => {
    await send(both);
    fs.chmodSync(at('Essay.md'), 0);
    expect((await bring(workspace(both))).data.tasks).toEqual(both);
    await send(both);
    expect(names()).toEqual(['Essay.md', 'Maths.md']);
    fs.chmodSync(at('Essay.md'), 0o600);
  });

  it('together with their Planner blocks, and both can come back', async () => {
    const block = { id: 'p', date: '2099-01-05', kind: 'task', taskId: 'a', taskTitle: 'Essay', modeId: '', modeName: 'Essay',
      modeIcon: '', modeColor: '', startTime: '09:00', endTime: '10:00', cycles: 1, workDuration: 60, breakDuration: 0, status: 'planned' } as unknown as ScheduleBlock;
    const before = workspace(both, { plans: { '2099-01-05': { date: '2099-01-05', blocks: [block], goals: [], timeWindows: [], isApproved: true, updatedAt: '' } } });
    await send(both);
    fs.rmSync(at('Essay.md'));
    const { data, removed } = await bring(before);
    expect(removed.map(item => item.id)).toEqual(['a']);
    expect(data.tasks.map(item => item.id)).toEqual(['b']);
    expect(data.plans['2099-01-05'].blocks).toEqual([]);
    const undone = restoreTask(data, before, data, 'a').data;
    expect(undone.tasks).toEqual(both);
    expect(undone.plans['2099-01-05'].blocks).toHaveLength(1);
  });
});

describe('what people write in a task note', () => {
  it('stays, wherever they write it', async () => {
    await send([task('a', 'Essay')]);
    edit('Essay.md', text => text.replace('tags:\n', 'due: 2027-01-05\naliases:\n  - Paper\ntags:\n  - school\n')
      .replace('## Control Details', '## Research\nMy research\n- [ ] find a book\n\n## Control Details')
      .replace(/## Notes\n[^]*/, '## Notes\nMy own words\n\n## Later\nMore'));
    await send([task('a', 'Better essay', { completed: true, completedAt: '2026-12-02T09:00:00.000Z' })]);
    expect(names()).toEqual(['Better essay.md']);
    const text = read('Better essay.md');
    for (const own of ['due: 2027-01-05', 'aliases:\n  - Paper', '  - school', '## Research\nMy research\n- [ ] find a book', '## Notes\nMy own words\n\n## Later\nMore']) {
      expect(text).toContain(own);
    }
    expect(text).toContain('# Better essay\n\n- [x] Better essay #task\n');
    expect(text).toContain('status: completed');
    expect(text).toContain('- **Status**: ✅ Completed');
    expect(text).not.toContain('control/pending');
    expect(text.match(/\*\*Status\*\*/g)).toHaveLength(1);
  });

  it('is the only thing in a note they made, apart from an id', async () => {
    const own = '- [ ] Buy milk\n- [ ] Buy eggs\n\nShop closes at 8\n';
    fs.mkdirSync(at(''), { recursive: true });
    fs.writeFileSync(at('Shopping.md'), own);
    const { data, needsIdBackfill } = await bring(workspace([]));
    expect(needsIdBackfill).toBe(true);
    expect(data.tasks.map(item => item.title)).toEqual(['Buy milk']);
    await send(data.tasks);
    expect(names()).toEqual(['Shopping.md']);
    expect(read('Shopping.md')).toBe(`---\nid: "${data.tasks[0].id}"\n---\n${own}`);
    await send([{ ...data.tasks[0], completed: true }]);
    expect(read('Shopping.md')).toContain('- [x] Buy milk\n- [ ] Buy eggs\n\nShop closes at 8\n');
  });

  it('is not written again when nothing changed, also with Windows line endings', async () => {
    await send([task('a', 'Essay')]);
    edit('Essay.md', text => text.replace(/\n/g, '\r\n'));
    const text = read('Essay.md');
    await send([task('a', 'Essay')]);
    expect(read('Essay.md')).toBe(text);
  });
});

describe('two tasks with the same name', () => {
  const a = task('a', 'Math'), b = task('b', 'Math');
  const write = (name: string, words: string) => edit(name, text => text.replace(/## Notes\n[^]*/, `## Notes\n${words}\n`));

  it('keep their own notes in any order', async () => {
    await send([a, b]);
    expect(names()).toEqual(['Math 01.12.2026.md', 'Math.md']);
    write('Math.md', 'Notes of A');
    write('Math 01.12.2026.md', 'Notes of B');
    for (const tasks of [[b, a], [b], [a, b]]) await send(tasks);
    expect([idOf('Math.md'), idOf('Math 01.12.2026.md')]).toEqual(['a', 'b']);
    expect(read('Math.md')).toContain('Notes of A');
    expect(read('Math 01.12.2026.md')).toContain('Notes of B');
    expect(read('Control Tasks.md')).toContain('[[Math 01.12.2026|');
  });

  it('keep them when finished tasks are left out, or a new task takes an old name', async () => {
    config = { ...config, includeCompleted: false };
    await send([a]);
    write('Math.md', 'Notes of A');
    await send([{ ...a, completed: true }, b]);
    expect([idOf('Math.md'), read('Math.md').includes('Notes of A')]).toEqual(['a', true]);
    await send([task('c', 'Math'), { ...a, title: 'Algebra' }, b]);
    expect(read('Algebra.md')).toContain('Notes of A');
  });

  it('never replace a note that has nothing to do with Control', async () => {
    fs.mkdirSync(at(''), { recursive: true });
    fs.writeFileSync(at('Math.md'), 'My formulas\n');
    await send([a]);
    expect(read('Math.md')).toBe('My formulas\n');
    expect(idOf('Math 01.12.2026.md')).toBe('a');
  });
});

describe('the marks of the Tasks plugin', () => {
  it.each([
    ['Essay #task ✅ 2026-12-29', 'Essay'], ['Essay #task 🔁 every week 📅 2026-12-29 ⏫', 'Essay'],
    ['#task Essay 📅 2026-12-29', 'Essay'], ['Essay ^ref-1', 'Essay'], ['Read 📅 plan', 'Read 📅 plan'], ['Fix task #task2', 'Fix task #task2'],
  ])('are not part of the name: %s', (text, title) => expect(splitTaskText(text).title).toBe(title));

  it('stay in the note, and the done date leaves with the tick', async () => {
    await send([task('a', 'Essay')]);
    edit('Essay.md', text => text.replace('- [ ] Essay #task', '- [x] Essay #task 📅 2026-12-30 ✅ 2026-12-29'));
    const { data } = await bring(workspace([task('a', 'Essay')]));
    expect(data.tasks[0]).toMatchObject({ title: 'Essay', completed: true });
    await send(data.tasks);
    expect(read('Essay.md')).toContain('- [x] Essay #task 📅 2026-12-30 ✅ 2026-12-29\n');
    await send([task('a', 'Essay')]);
    expect(read('Essay.md')).toContain('- [ ] Essay #task 📅 2026-12-30\n');
  });
});

it('a task renamed in Obsidian is renamed in the Planner too', async () => {
  const block = { id: 'p', date: '2099-01-05', kind: 'task', taskId: 'a', taskTitle: 'Essay', modeId: '', modeName: 'Essay', modeIcon: '',
    modeColor: '', startTime: '09:00', endTime: '10:00', cycles: 1, workDuration: 60, breakDuration: 0, status: 'planned' } as unknown as ScheduleBlock;
  await send([task('a', 'Essay')]);
  edit('Essay.md', text => text.replace('- [ ] Essay #task', '- [ ] Long essay #task'));
  const { data } = await bring(workspace([task('a', 'Essay')], {
    plans: { '2099-01-05': { date: '2099-01-05', blocks: [block], goals: [], timeWindows: [], isApproved: true, updatedAt: '' } },
  }));
  expect(data.tasks[0].title).toBe('Long essay');
  expect(data.plans['2099-01-05'].blocks[0].taskTitle).toBe('Long essay');
});
