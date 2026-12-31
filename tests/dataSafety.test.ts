import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { failWrite } = vi.hoisted(() => ({ failWrite: { code: '', match: '' } }));
vi.mock('../services/electron/safeFiles', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/electron/safeFiles')>();
  return { ...actual, atomicText: (file: string, content: string, durable?: boolean) => {
    if (failWrite.code && file.endsWith(failWrite.match)) throw Object.assign(new Error('Injected'), { code: failWrite.code });
    actual.atomicText(file, content, durable);
  } };
});
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));

import type { Cipher } from '../services/electron/google/credentials';
import { controlAppData, storeCopy, storeHealth } from '../services/electron/ipcModels';
import { LocalStore } from '../services/electron/store';
import { confirmUnsaved } from '../services/electron/unsavedQuit';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { isAppLocation, isAppName, modeProblem, vaultFolderProblem } from '../src/desktop/services/limits';
import { StorageService, WorkspaceLoadError } from '../src/desktop/services/storage';
import { getStoreHealth, nameRecords, saveProblemText } from '../src/desktop/services/storeHealth';
import type { ControlAppData, ScheduleBlock, TaskItem } from '../src/desktop/types';

const cipher: Cipher = { secure: true, encrypt: b => Buffer.from(b).reverse(), decrypt: b => Buffer.from(b).reverse() };
const dirs: string[] = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-safety-')); dirs.push(dir); return dir; };
afterEach(() => {
  failWrite.code = '';
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) { fs.chmodSync(dir, 0o700); fs.rmSync(dir, { recursive: true, force: true }); }
});

const at = '2026-12-01T09:00:00.000Z';
const day = '2026-12-29';
const task = (id: string, extra: object = {}) => ({ id, title: id, completed: false, order: 0, createdAt: at, ...extra }) as TaskItem;
const block = (id: string, extra: object = {}) => ({
  id, date: day, startTime: '09:00', endTime: '10:00', kind: 'event', modeId: '', modeName: id, modeIcon: '', modeColor: '#fff',
  workDuration: 50, breakDuration: 10, cycles: 1, status: 'approved', ...extra,
}) as ScheduleBlock;
const session = { id: 's1', modeId: 'm', modeName: 'Deep', modeIcon: 'x', isChillMode: false, startTime: at, endTime: at,
  plannedWorkMinutes: 50, actualWorkMinutes: 50, plannedCycles: 1, completedCycles: 1, status: 'completed' as const, countTowardStats: true };
const workspace = (extra: Partial<ControlAppData> = {}): ControlAppData => ({
  ...structuredClone(INITIAL_APP_DATA),
  tasks: [task('a'), task('b'), task('c')],
  sessions: [{ ...session }, { ...session, id: 's2' }],
  notes: [{ id: 'n1', content: 'one', createdAt: at, updatedAt: at }, { id: 'n2', content: 'two', createdAt: at, updatedAt: at }],
  plans: { [day]: { date: day, goals: [], timeWindows: [], isApproved: true, updatedAt: at, blocks: [block('x'), block('y')] } },
  ...extra,
});
const put = (dir: string, data: unknown) => fs.writeFileSync(path.join(dir, 'data.json'), typeof data === 'string' ? data : JSON.stringify(data));
const text = (dir: string) => fs.readFileSync(path.join(dir, 'data.json'), 'utf8');
const saved = (dir: string) => JSON.parse(text(dir)) as ControlAppData;
const backups = (dir: string, prefix = '') => fs.existsSync(path.join(dir, 'backups')) ? fs.readdirSync(path.join(dir, 'backups')).filter(name => name.startsWith(prefix)).sort() : [];
const open = (dir: string) => { const store = new LocalStore(dir); store.unlock(cipher); return store; };
/** A store with the usual workspace already on disk. */
const ready = () => { const dir = tmp(); put(dir, workspace()); return { dir, store: open(dir) }; };

describe('values the screens can produce', () => {
  it('accepts real app names and locations, and nothing that could leave the app list', () => {
    for (const name of ['Safari', 'Overwatch®', 'Among Us!', 'Яндекс Музыка', '1Password 7', 'Adobe Photoshop: Beta']) expect(isAppName(name), name).toBe(true);
    for (const name of ['', ' ', '-rf', '../x', 'a\\b', 'a\nb', 'x'.repeat(121)]) expect(isAppName(name), name).toBe(false);
    expect(isAppLocation('/Applications/Safari.app')).toBe(true);
    for (const file of ['/Applications/../x.app', '//x.app', '/bin/sh', 'Safari.app', '/a\n.app']) expect(isAppLocation(file), file).toBe(false);
  });

  it('saves a mode that allows Safari, together with everything after it', () => {
    const { dir, store } = ready();
    const data = store.get();
    data.modes[0].allowedApps = ['/Applications/Safari.app', 'Overwatch®'];
    data.modes[0].blockedApps = ['Among Us!'];
    data.tasks.push(task('later'));
    expect(store.save(data)).toBe(true);
    expect(store.flush()).toBe(true);
    expect(store.problem).toBeUndefined();
    const reopened = open(dir).get();
    expect(reopened.modes[0].allowedApps).toEqual(['/Applications/Safari.app', 'Overwatch®']);
    expect(reopened.tasks.map(item => item.id)).toContain('later');
    // A location is only an allowed app, never one to close.
    data.modes[0].blockedApps = ['/Applications/Safari.app'];
    expect(controlAppData(data)).toBe(false);
  });

  it('agrees with the save check at each limit and one past it', () => {
    const apps = (count: number) => Array.from({ length: count }, (_, i) => `App ${i}`);
    const sites = (count: number) => Array.from({ length: count }, (_, i) => `site${i}.com`);
    const cases: Array<[Partial<ControlAppData['modes'][0]>, boolean]> = [
      [{ blockedApps: apps(200) }, true], [{ blockedApps: apps(201) }, false],
      [{ allowedApps: apps(200) }, true], [{ allowedApps: apps(201) }, false],
      [{ blocklist: sites(500) }, true], [{ blocklist: sites(501) }, false],
      [{ allowlist: sites(500) }, true], [{ allowlist: sites(501) }, false],
    ];
    for (const [change, fits] of cases) {
      const data = workspace();
      Object.assign(data.modes[0], change);
      expect(modeProblem(data.modes[0]) === undefined).toBe(fits);
      expect(controlAppData(data)).toBe(fits);
    }
    for (const [name, fits] of [['', true], ['Tasks', true], ['My tasks', true], ['Notes', false], ['days', false], ['Work/Tasks', false], ['a.', false]] as const) {
      const data = workspace();
      data.settings.obsidian = { ...data.settings.obsidian!, folderName: name };
      expect(vaultFolderProblem(name) === undefined, name).toBe(fits);
      expect(controlAppData(data), name).toBe(fits);
    }
  });
});

describe('saving', () => {
  it('saves everything else when one record is invalid, keeps its last good version and says so', () => {
    const { dir, store } = ready();
    const seen = vi.fn();
    store.onHealthChange = seen;
    const data = store.get() as unknown as { tasks: object[]; modes: Array<{ name: unknown }> };
    data.modes[0].name = 5;
    data.tasks[1] = task('b', { title: 'edited' });
    data.tasks.push(task('d', { order: 'first' }), task('e'));
    expect(store.save(data)).toBe(true);
    expect(store.flush()).toBe(true);
    expect(saved(dir).modes[0].name).toBe(workspace().modes[0].name);
    expect(saved(dir).tasks.map(item => item.title)).toEqual(['a', 'edited', 'c', 'e']);
    expect(store.problem).toEqual({ reason: 'invalid', records: [{ kind: 'mode' }, { kind: 'task', label: 'd' }] });
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ problem: store.problem }));
    expect(storeHealth(store.health)).toBe(true);
    const kept = JSON.parse(fs.readFileSync(path.join(dir, 'backups', 'unsaved.json'), 'utf8'));
    expect(kept.records.map((item: { id: string }) => item.id)).toEqual([workspace().modes[0].id, 'd']);
    expect(store.exportSnapshot()).toContain('"first"');

    expect(store.save(store.get())).toBe(true);
    expect(store.problem).toBeUndefined();
    expect(backups(dir)).not.toContain('unsaved.json');
  });

  it('keeps commits working while another record is invalid', () => {
    const { dir, store } = ready();
    const data = store.get();
    (data.modes[0] as { order: unknown }).order = 'x';
    data.tasks.push(task('committed'));
    expect(store.commit(data)).toBe(true);
    expect(saved(dir).tasks.map(item => item.id)).toContain('committed');
    expect(store.problem?.reason).toBe('invalid');
  });

  it('saves incoming Google changes completely or not at all', () => {
    const { dir, store } = ready();
    const data = store.get();
    data.tasks.push(task('local'));
    data.plans[day].blocks.push(block('gcal-1', { source: 'google', googleCalendarEventId: 'e1', startTime: 'soon' }));
    expect(store.commitGoogleChanges(data)).toBe(false);
    expect(saved(dir).tasks).toHaveLength(3);
    data.plans[day].blocks.pop();
    expect(store.commitGoogleChanges(data)).toBe(true);
  });

  it.each([['ENOSPC', 'full'], ['EACCES', 'denied'], ['EIO', 'disk']])('reports %s, keeps the old file whole and clears after a retry', (code, reason) => {
    const { dir, store } = ready();
    const before = text(dir);
    const data = store.get();
    data.tasks.push(task('waiting'));
    Object.assign(failWrite, { code, match: 'data.json' });
    expect(store.save(data)).toBe(true);
    expect(store.flush()).toBe(false);
    expect(store.commit(data)).toBe(false);
    expect(store.problem).toEqual({ reason });
    expect(text(dir)).toBe(before);
    failWrite.code = '';
    expect(store.flush()).toBe(true);
    expect(store.problem).toBeUndefined();
    expect(saved(dir).tasks.map(item => item.id)).toContain('waiting');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('reports a folder that really is not writable', () => {
    const { dir, store } = ready();
    const data = store.get();
    data.tasks.push(task('waiting'));
    fs.chmodSync(dir, 0o500);
    store.save(data);
    expect(store.flush()).toBe(false);
    expect(store.problem).toEqual({ reason: 'denied' });
    fs.chmodSync(dir, 0o700);
    expect(store.flush()).toBe(true);
  });

  it('asks before quitting only while something is unsaved', async () => {
    const { dir, store } = ready();
    const answers: number[] = [];
    const dialog = {
      showMessageBox: vi.fn(async () => ({ response: answers.shift()!, checkboxChecked: false })),
      showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: path.join(dir, 'copy.json') })),
    };
    const ask = () => confirmUnsaved(store, null, dialog as never);
    expect(await ask()).toBe(true);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();

    const data = store.get();
    data.tasks.push(task('waiting'));
    Object.assign(failWrite, { code: 'ENOSPC', match: `${path.basename(dir)}/data.json` });
    store.save(data);
    answers.push(3);
    expect(await ask()).toBe(false);
    answers.push(2);
    expect(await ask()).toBe(true);
    answers.push(1);
    expect(await ask()).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'copy.json'), 'utf8')).toContain('waiting');
    dialog.showMessageBox.mockImplementationOnce(async () => { failWrite.code = ''; return { response: 0, checkboxChecked: false }; });
    expect(await ask()).toBe(true);
    expect(saved(dir).tasks.map(item => item.id)).toContain('waiting');
  });
});

describe('loading', () => {
  const damage: Array<[string, (data: ControlAppData) => void, (data: ControlAppData) => unknown, unknown]> = [
    ['task', d => { d.tasks[1].title = 5 as never; }, d => d.tasks.map(x => x.id), ['a', 'c']],
    ['session', d => { d.sessions[0].status = 'odd' as never; }, d => d.sessions.map(x => x.id), ['s2']],
    ['note', d => { d.notes![0].content = null as never; }, d => d.notes!.map(x => x.id), ['n2']],
    ['planner item', d => { d.plans[day].blocks[0].startTime = '99:99'; }, d => d.plans[day].blocks.map(x => x.id), ['y']],
    ['dailyGoalMinutes setting', d => { d.settings.dailyGoalMinutes = 'x' as never; }, d => d.settings.dailyGoalMinutes, INITIAL_APP_DATA.settings.dailyGoalMinutes],
    ['running session', d => { d.activeSession = { phase: 'work' } as never; }, d => d.activeSession, null],
    ['unknown “habits” data', d => { (d as unknown as { habits: unknown }).habits = []; }, d => d.tasks.length, 3],
  ];
  it.each(damage)('leaves out only a damaged %s and keeps the original file byte for byte', (kind, change, read, expected) => {
    const dir = tmp();
    const data = workspace();
    change(data);
    put(dir, data);
    const original = text(dir);
    const store = open(dir);
    expect(store.health).toMatchObject({ outcome: 'repaired', recovery: { reason: 'repaired', count: 1, records: [{ kind }] } });
    expect(read(store.get())).toEqual(expected);
    expect(store.get().tasks.length).toBeGreaterThanOrEqual(2);
    const [copy] = backups(dir, 'set-aside-');
    expect(fs.readFileSync(path.join(dir, 'backups', copy), 'utf8')).toBe(original);
    expect(store.paused).toBe(true);
    store.flush();
    // The next launch still waits for the person, even though the file is clean now.
    const again = open(dir);
    expect(again.health.outcome).toBe('ok');
    expect(again.paused).toBe(true);
    expect(backups(dir, 'set-aside-')).toHaveLength(1);
  });

  it('drops only a field it does not know from a record', () => {
    const dir = tmp();
    put(dir, workspace({ tasks: [task('a', { colour: 'red' }), task('b')] }));
    const store = open(dir);
    expect(store.get().tasks).toEqual([task('a'), task('b')]);
    expect(store.health.recovery?.count).toBe(1);
  });

  it.each([
    ['broken text', '{broken', 'damaged'], ['a cut-off file', JSON.stringify(workspace()).slice(0, 400), 'damaged'],
    ['an empty file', '', 'damaged'], ['another kind of file', '{"hello":1}', 'damaged'], ['a list', '[]', 'damaged'],
    ['a whole list replaced', { ...workspace(), tasks: 'gone' }, 'damaged'],
    ['a newer format', { ...workspace(), formatVersion: 99 }, 'newer'],
  ] as const)('never opens or overwrites %s', (_name, content, failure) => {
    const dir = tmp();
    put(dir, content);
    const before = text(dir);
    const store = open(dir);
    expect(store.health).toMatchObject({ outcome: 'failed', failure });
    expect(store.readByWindow()).toBeNull();
    expect(store.paused).toBe(true);
    expect(store.save(workspace())).toBe(false);
    expect(store.commit(workspace())).toBe(false);
    store.makeLaunchCopies('1.2.0');
    store.flush();
    expect(text(dir)).toBe(before);
    expect(fs.readdirSync(dir)).toEqual(['data.json']);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('leaves a temporarily unreadable file in place and opens it on retry', () => {
    const dir = tmp();
    put(dir, workspace());
    fs.chmodSync(path.join(dir, 'data.json'), 0);
    const store = open(dir);
    expect(store.health).toMatchObject({ outcome: 'failed', failure: 'unreadable' });
    fs.chmodSync(path.join(dir, 'data.json'), 0o600);
    expect(store.retry().outcome).toBe('ok');
    expect(store.readByWindow()?.tasks).toHaveLength(3);
    expect(fs.readdirSync(dir)).toEqual(['data.json']);
  });

  it('starts normally for a new user, but not when earlier files are still there', () => {
    const dir = tmp();
    expect(open(dir).health).toEqual({ outcome: 'fresh', earlierFile: false });
    fs.rmSync(path.join(dir, 'data.json'));
    fs.writeFileSync(path.join(dir, 'google-data.json'), 'x');
    expect(open(dir).health).toMatchObject({ outcome: 'failed', failure: 'missing' });
  });

  it('offers a file that an older version set aside', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'data.json.recovery-18965437-390c-4b01-8fe0-7a767efa2f3c'), JSON.stringify(workspace()));
    put(dir, INITIAL_APP_DATA);
    const store = open(dir);
    expect(store.health).toMatchObject({ outcome: 'ok', earlierFile: true });
    const [copy] = store.copies();
    expect(copy).toMatchObject({ kind: 'set-aside', tasks: 3, damaged: 0 });
    expect(store.restoreCopy(copy.id)).toBe(true);
    expect(store.health.earlierFile).toBe(false);
    expect(saved(dir).tasks).toHaveLength(3);
  });
});

describe('the window reading its data', () => {
  const page = (api: object, storage: Record<string, string> = {}) => {
    vi.stubGlobal('window', { controlAPI: api });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage[key] ?? null, setItem: (key: string, value: string) => { storage[key] = value; },
      removeItem: (key: string) => { delete storage[key]; },
    });
  };

  it.each([['returns nothing', async () => null], ['fails', async () => { throw new Error('x'); }]])('saves nothing when reading %s', async (_name, getData) => {
    const saveData = vi.fn();
    page({ getData, saveData }, { control_system_app_data_v1: JSON.stringify(workspace()) });
    await expect(new StorageService().loadData()).rejects.toBeInstanceOf(WorkspaceLoadError);
    expect(saveData).not.toHaveBeenCalled();
  });

  it('passes on why the workspace could not be opened', async () => {
    const health = { outcome: 'failed', failure: 'damaged', earlierFile: false };
    page({ storeHealth: async () => health, getData: vi.fn() });
    await expect(new StorageService().loadData()).rejects.toMatchObject({ health });
  });

  it('opens even if a copy left by a very old version is incomplete', async () => {
    const saveData = vi.fn(async () => ({ status: 'queued' }));
    page({ getData: async () => workspace(), saveData }, { control_system_app_data_v1: JSON.stringify({ ...workspace(), plans: { [day]: {} } }) });
    expect((await new StorageService().loadData()).tasks).toHaveLength(3);
    expect(saveData).not.toHaveBeenCalled();
  });

  it('shows a message for every failed save and removes it after a good one', async () => {
    const saveData = vi.fn();
    page({ saveData });
    const service = new StorageService();
    saveData.mockRejectedValueOnce(new Error('gone'));
    expect(await service.saveData(workspace())).toBe(false);
    expect(getStoreHealth().problem).toEqual({ reason: 'disk' });
    saveData.mockResolvedValueOnce({ status: 'queued', problem: { reason: 'full' } });
    expect(await service.saveData(workspace())).toBe(true);
    expect(getStoreHealth().problem).toEqual({ reason: 'full' });
    saveData.mockResolvedValueOnce({ status: 'written' });
    await service.saveData(workspace());
    expect(getStoreHealth().problem).toBeUndefined();
  });

  it('writes at once while the window closes, also what is saved after that', async () => {
    const saveData = vi.fn(async () => ({ status: 'queued' }));
    const commitWorkspace = vi.fn(() => true);
    page({ saveData, commitWorkspace });
    const service = new StorageService();
    service.saveBeforeClosing(workspace());
    expect(commitWorkspace).not.toHaveBeenCalled();
    // A text field hands over its last words after the workspace was told to close.
    const last = workspace();
    expect(await service.saveData(last)).toBe(true);
    expect(commitWorkspace).toHaveBeenCalledExactlyOnceWith(last);
    expect(saveData).not.toHaveBeenCalled();
  });

  it('does not leave a waiting save behind when the window closes', () => {
    const commitWorkspace = vi.fn(() => true);
    page({ saveData: () => new Promise(() => undefined), commitWorkspace });
    const service = new StorageService();
    void service.saveData(workspace());
    service.saveBeforeClosing(workspace());
    expect(commitWorkspace).toHaveBeenCalledOnce();
  });

  it('names the item in plain words', () => {
    expect(nameRecords([{ kind: 'mode', label: 'Deep work' }])).toBe('the mode “Deep work”');
    expect(nameRecords([{ kind: 'task' }], 3)).toBe('one task and 2 more items');
    expect(saveProblemText({ reason: 'invalid', records: [{ kind: 'mode', label: 'X' }] }).detail).toContain('Everything else is saved');
  });
});

describe('copies', () => {
  it('makes one copy per version and per day, keeps seven days and never copies an empty workspace', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 1, 12) });
    const { dir, store } = ready();
    store.makeLaunchCopies('1.2.0');
    expect(backups(dir)).toEqual(['auto-2026-12-01.json', 'before-update-1.2.0.json']);
    expect(fs.existsSync(path.join(dir, 'data.previous.json'))).toBe(true);
    for (let i = 2; i <= 10; i++) {
      vi.setSystemTime(new Date(2026, 11, i, 12));
      const data = store.get();
      data.tasks.push(task(`day-${i}`));
      store.save(data);
      store.flush();
      const file = path.join(dir, 'backups', `auto-2026-12-${String(i).padStart(2, '0')}.json`);
      fs.utimesSync(file, new Date(), new Date());
    }
    expect(backups(dir, 'auto-')).toEqual(['04', '05', '06', '07', '08', '09', '10'].map(d => `auto-2026-12-${d}.json`));
    vi.setSystemTime(new Date(2026, 11, 11, 12));
    store.save(structuredClone(INITIAL_APP_DATA));
    store.flush();
    expect(backups(dir, 'auto-')).toHaveLength(7);
    expect(store.copies().every(copy => storeCopy(copy))).toBe(true);
  });

  it('goes back to the newest usable copy and keeps the damaged file', () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, 'backups'));
    const older = path.join(dir, 'backups', 'auto-2026-12-01.json');
    fs.writeFileSync(older, JSON.stringify(workspace()));
    fs.utimesSync(older, new Date(at), new Date(at));
    fs.writeFileSync(path.join(dir, 'backups', 'auto-2026-12-02.json'), '{cut');
    put(dir, '{broken');
    const store = open(dir);
    const copies = store.copies();
    expect(copies.map(copy => copy.id)).toEqual(['auto-2026-12-01.json']);
    expect(store.restoreCopy('../data.json')).toBe(false);
    expect(store.restoreCopy('auto-2026-12-02.json')).toBe(false);
    expect(text(dir)).toBe('{broken');
    expect(store.restoreCopy(copies[0].id)).toBe(true);
    // Saves from the window's old data are ignored until it reads the copy.
    expect(store.save(structuredClone(INITIAL_APP_DATA))).toBe(false);
    expect(store.readByWindow()?.tasks).toHaveLength(3);
    expect(store.save(store.get())).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'backups', backups(dir, 'set-aside-')[0]), 'utf8')).toBe('{broken');
    expect(store.health).toMatchObject({ outcome: 'restored', recovery: { reason: 'restored', from: at } });
    expect(store.confirmRecovery()).toBe(false);
    expect(store.markLinksKept()).toBe(true);
    expect(store.confirmRecovery()).toBe(true);
    expect(store.paused).toBe(false);
    expect(open(dir).health).toEqual({ outcome: 'ok', earlierFile: false });
  });

  it('changes nothing if the chosen copy cannot be written', () => {
    const { dir, store } = ready();
    store.makeLaunchCopies('1.2.0');
    const before = text(dir);
    Object.assign(failWrite, { code: 'ENOSPC', match: `${path.basename(dir)}/data.json` });
    expect(store.restoreCopy('before-update-1.2.0.json')).toBe(false);
    expect(store.startEmpty()).toBe(false);
    failWrite.code = '';
    expect(text(dir)).toBe(before);
    expect(store.paused).toBe(false);
    expect(open(dir).paused).toBe(false);
  });

  it('starts empty only on request and keeps the old files', () => {
    const dir = tmp();
    put(dir, '{broken');
    const store = open(dir);
    expect(store.startEmpty()).toBe(true);
    expect(saved(dir).tasks).toEqual([]);
    expect(backups(dir, 'set-aside-')).toHaveLength(1);
    expect(store.health.recovery?.reason).toBe('empty');
  });

  it('never writes Google data unencrypted, restores it from a copy and removes it on request', () => {
    const dir = tmp();
    const link = { accountId: 'acct', listId: 'list', remoteId: 'r1' };
    const data = workspace();
    data.tasks.push(task('gtask-1', { title: 'SECRET_TASK', googleTask: link }));
    data.plans[day].blocks.push(block('gcal-1', { source: 'google', modeName: 'SECRET_EVENT', googleCalendarEventId: 'e1' }));
    put(dir, data);
    const store = open(dir);
    store.makeLaunchCopies('1.2.0');
    const bad = store.get();
    (bad.tasks.at(-1) as { order: unknown }).order = 'x';
    store.save(bad);
    store.flush();
    expect(store.problem?.records).toEqual([{ kind: 'task' }]);
    const everything = () => [dir, path.join(dir, 'backups')].flatMap(folder => fs.readdirSync(folder).map(name => path.join(folder, name)))
      .filter(file => fs.statSync(file).isFile()).map(file => fs.readFileSync(file, 'utf8')).join('\n');
    expect(everything()).not.toContain('SECRET');
    expect(store.restoreCopy('before-update-1.2.0.json')).toBe(true);
    expect(store.get().tasks.at(-1)?.title).toBe('SECRET_TASK');
    expect(store.get().plans[day].blocks.at(-1)?.modeName).toBe('SECRET_EVENT');
    expect(everything()).not.toContain('SECRET');

    store.readByWindow();
    const plain = store.get();
    plain.tasks.pop();
    plain.plans[day].blocks.pop();
    expect(store.commit(plain)).toBe(true);
    expect(store.discardGoogleData()).toBe(true);
    expect(fs.readdirSync(path.join(dir, 'backups')).filter(name => name.includes('.google.'))).toEqual([]);
  });

  it('keeps the other Google items when one encrypted record is damaged', () => {
    const dir = tmp();
    const data = workspace();
    data.plans[day].blocks.push(block('g1', { source: 'google', googleCalendarEventId: 'e1' }), block('g2', { source: 'google', googleCalendarEventId: 'e2' }));
    put(dir, data);
    open(dir);
    const file = path.join(dir, 'google-data.json');
    const envelope = JSON.parse(fs.readFileSync(file, 'utf8'));
    const sidecar = JSON.parse(Buffer.from(envelope.data, 'base64').reverse().toString());
    sidecar.blocks[0].block.startTime = 'soon';
    fs.writeFileSync(file, JSON.stringify({ ...envelope, data: Buffer.from(JSON.stringify(sidecar)).reverse().toString('base64') }));
    const store = open(dir);
    expect(store.googleDataState).toBe('ok');
    expect(store.get().plans[day].blocks.map(item => item.id)).toEqual(['x', 'y', 'g2']);
    expect(store.health).toMatchObject({ outcome: 'repaired', recovery: { count: 1 } });
    expect(store.paused).toBe(true);
  });
});
