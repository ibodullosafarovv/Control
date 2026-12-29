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
import { dataPath } from '../services/electron/platform';
import { canUseVault, reloadVaultGrant } from '../services/electron/safeFiles';
import { mergeImportedTasks } from '../src/desktop/services/obsidian';
import type { ObsidianConfig, TaskItem } from '../src/desktop/types';

const task = (id: string, title: string, extra: Partial<TaskItem> = {}): TaskItem =>
  ({ id, title, completed: false, order: 0, createdAt: '2026-12-01T09:00:00.000Z', ...extra });
let tmp: string;
let config: ObsidianConfig;
let note: string;
beforeEach(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'control-reconnect-')));
  picked.vault = path.join(tmp, 'vault');
  fs.mkdirSync(picked.vault);
  await obsidianManager.selectDirectory(null);
  config = { enabled: true, vaultPath: picked.vault, folderName: '', syncFormat: 'both', autoSync: true, includeCompleted: true };
  note = path.join(picked.vault, 'Control', 'Tasks', 'Essay.md');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const boot = async (tasks: TaskItem[], over: Partial<ObsidianConfig> = {}) => {
  reloadVaultGrant();
  const read = await obsidianManager.readTasks({ ...config, ...over });
  expect(read.success).toBe(true);
  return mergeImportedTasks(tasks, read.tasks, [], []).tasks;
};

describe('the Obsidian folder after a restart', () => {
  it('stays usable, and nothing else becomes usable', () => {
    reloadVaultGrant();
    expect(canUseVault(picked.vault)).toBe(true);
    expect(canUseVault(tmp)).toBe(false);
  });

  it('is refused when another folder took its place, and works again when it returns', () => {
    const away = path.join(tmp, 'away');
    fs.renameSync(picked.vault, away);
    reloadVaultGrant();
    expect(canUseVault(picked.vault)).toBe(false);
    fs.mkdirSync(picked.vault);
    expect(canUseVault(picked.vault)).toBe(false);
    fs.rmdirSync(picked.vault);
    fs.renameSync(away, picked.vault);
    expect(canUseVault(picked.vault)).toBe(true);
  });

  it.each(['', '{', 'null', '{"root":"../x","ino":1,"born":1}', '{"root":5}'])('is refused when the saved permission is damaged: %s', saved => {
    fs.writeFileSync(dataPath('vault-grant.json'), saved);
    reloadVaultGrant();
    expect(canUseVault(picked.vault)).toBe(false);
  });
});

describe('notes read after a restart', () => {
  it('do not undo work done in Control since the last sync', async () => {
    await obsidianManager.syncTasks([task('a', 'Essay')], [], config);
    const newer = task('a', 'Better essay', { completed: true, completedAt: '2026-12-02T09:00:00.000Z' });
    expect(await boot([newer])).toEqual([newer]);
  });

  it('bring in an edit made in Obsidian, once', async () => {
    await obsidianManager.syncTasks([task('a', 'Essay')], [], config);
    fs.writeFileSync(note, fs.readFileSync(note, 'utf8').replace('- [ ]', '- [x]'));
    expect((await boot([task('a', 'Essay')]))[0].completed).toBe(true);
    // Reopened in Control afterwards: the same note is no longer news.
    expect((await boot([task('a', 'Essay')]))[0].completed).toBe(false);
  });

  it('do not undo a rename, although an older version left the old note in the folder', async () => {
    await obsidianManager.syncTasks([task('a', 'Essay')], [], config);
    const old = fs.readFileSync(note, 'utf8');
    await obsidianManager.syncTasks([task('a', 'Better essay')], [], config);
    expect(fs.existsSync(note)).toBe(false);
    fs.writeFileSync(note, old);
    await obsidianManager.syncTasks([task('a', 'Better essay')], [], config);
    expect((await boot([task('a', 'Better essay')])).map(item => item.title)).toEqual(['Better essay']);
  });

  it('still bring back a task that is missing in Control', async () => {
    await obsidianManager.syncTasks([task('a', 'Essay')], [], config);
    expect((await boot([])).map(item => item.id)).toEqual(['a']);
  });

  it('are judged by the last sync time when an older version wrote them', async () => {
    await obsidianManager.syncTasks([task('a', 'Essay')], [], config);
    const old = async (written: string) => {
      fs.rmSync(dataPath('vault-notes.json'), { force: true });
      fs.utimesSync(note, new Date(written), new Date(written));
      return (await boot([task('a', 'Newer')], { lastSyncedAt: '2026-12-10T09:00:00.000Z' }))[0].title;
    };
    expect(await old('2026-12-10T08:59:59.000Z')).toBe('Newer');
    expect(await old('2026-12-11T09:00:00.000Z')).toBe('Essay');
  });
});
