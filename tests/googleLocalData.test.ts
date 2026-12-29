import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.CONTROL_DATA_DIR = `/tmp/control-local-data-test-${process.pid}`; });
const { send, failedWrite } = vi.hoisted(() => ({
  send: { fn: (_c: string, _m: unknown) => undefined as void },
  failedWrite: { file: '' },
}));
vi.mock('../services/electron/safeFiles', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/electron/safeFiles')>();
  return {
    ...actual,
    atomicText: (file: string, content: string) => {
      if (file === failedWrite.file) throw new Error('Injected base write failure');
      actual.atomicText(file, content);
    },
  };
});
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, 'utf8').reverse(),
    decryptString: (value: Buffer) => Buffer.from(value).reverse().toString('utf8'),
  },
  shell: { openExternal: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

import { unavailableCipher, type Cipher } from '../services/electron/google/credentials';
import { OAuthFlow } from '../services/electron/google/oauth';
import { GoogleSyncService } from '../services/electron/google/service';
import { SyncStateStore } from '../services/electron/google/state';
import { hasSyncedGoogleData, localGoogleRemoval, mergeGoogleData, minimizeGoogleRaw, splitGoogleData } from '../services/electron/googleLocalData';
import { controlAppData } from '../services/electron/ipcModels';
import { open, seal } from '../services/electron/secureJson';
import { LocalStore } from '../services/electron/store';
import { buildWidgetState } from '../services/electron/widgetBridge';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { applyGoogleTaskChanges } from '../src/desktop/services/googleTaskData';
import { applyMutationsToData } from '../src/desktop/services/googleSync';
import { mutateSpazioTasks, spazioRevision, spazioTaskList } from '../src/desktop/services/spazioTasks';
import type { ControlAppData, GoogleApplyMutations, ScheduleBlock, TaskItem } from '../src/desktop/types';

const cipher: Cipher = { secure: true, encrypt: b => Buffer.from(b).reverse(), decrypt: b => Buffer.from(b).reverse() };
const otherKey: Cipher = { secure: true, encrypt: b => Buffer.from(b), decrypt: () => null };
const failingEncrypt: Cipher = { secure: true, encrypt: () => null, decrypt: b => Buffer.from(b).reverse() };

const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'control-gdata-')); dirs.push(d); return d; };
afterEach(() => { vi.restoreAllMocks(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const DAY = new Date().toISOString().slice(0, 10).replace(/^(\d+)-(\d+)-(\d+)$/, (_m, y, mo, d) => `${y}-${mo}-${d}`);
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
void DAY;

function block(id: string, overrides: Partial<ScheduleBlock> = {}): ScheduleBlock {
  return {
    id, kind: 'event', date: today, startTime: '09:00', endTime: '10:00', modeId: '', modeName: 'Planning',
    modeIcon: 'target', modeColor: '#38bdf8', workDuration: 50, breakDuration: 10, cycles: 1, status: 'approved', ...overrides,
  };
}
const task = (id: string, overrides: Partial<TaskItem> = {}): TaskItem =>
  ({ id, title: id, completed: false, order: 0, createdAt: '2026-12-01T00:00:00.000Z', ...overrides });
const link = { accountId: 'acct', listId: 'list', remoteId: 'r1' };

/** A workspace with every kind of Google-derived record next to ordinary ones. */
function workspace(): ControlAppData {
  const data = structuredClone(INITIAL_APP_DATA);
  data.settings.googleCalendar.userEmail = 'legacy-workspace@example.com';
  const raw = JSON.stringify({ kind: 'calendar#event', id: 'e1', attendees: [{ email: 'guest@example.com' }], organizer: { email: 'boss@example.com' } });
  data.plans = { [today]: { date: today, goals: [], timeWindows: [], isApproved: true, updatedAt: '2026-12-01T00:00:00.000Z', blocks: [
    block('local-1', { modeName: 'My own block' }),
    block('gcal-abc', { source: 'google', modeName: 'SECRET_EVENT_TITLE', description: 'SECRET_EVENT_NOTES', googleCalendarEventId: 'e1', googleRaw: raw }),
    block('pushed-1', { source: 'control', modeName: 'Pushed block', googleCalendarEventId: 'e2', googleEventETag: '"1"' }),
    block('cycle-1', { kind: 'task', taskId: 'gtask-1', taskTitle: 'SECRET_TASK_TITLE', modeName: 'SECRET_TASK_TITLE · Cycle 1/2', description: 'SECRET_TASK_NOTES' }),
  ] } };
  data.tasks = [
    task('local-task'),
    task('gtask-1', { title: 'SECRET_TASK_TITLE', description: 'SECRET_TASK_NOTES', googleTask: link }),
    task('pushed-task', { title: 'Mine, synced', googleTask: { ...link, remoteId: 'r2' } }),
    task('child', { title: 'Child of Google task', parentTaskId: 'gtask-1' }),
    task('mirror', { title: 'SECRET_EVENT_TITLE', source: 'calendar', sourceId: 'gcal-abc' }),
    task('local-task-2'),
  ];
  data.googleTaskDeletions = [{ localId: 'gone', link: { ...link, remoteId: 'r9', baseline: { title: 'SECRET_DELETED', description: '', scheduledDate: null, completed: false, parentId: null } } }];
  data.notes = [{ id: 'n1', content: 'my note', taskId: 'gtask-1', taskTitle: 'SECRET_TASK_TITLE', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }];
  data.sessions = [{
    id: 's1', modeId: 'm', modeName: 'Deep', modeIcon: 'x', isChillMode: false, startTime: '2026-12-01T09:00:00.000Z',
    endTime: '2026-12-01T10:00:00.000Z', plannedWorkMinutes: 50, actualWorkMinutes: 50, plannedCycles: 1, completedCycles: 1,
    status: 'completed', countTowardStats: true, taskIds: ['gtask-1'], taskTitles: ['SECRET_TASK_TITLE'], completedTaskTitles: ['SECRET_TASK_TITLE'],
  }];
  return data;
}
const SECRETS = ['SECRET_EVENT_TITLE', 'SECRET_EVENT_NOTES', 'SECRET_TASK_TITLE', 'SECRET_TASK_NOTES', 'SECRET_DELETED', 'guest@example.com', 'legacy-workspace@example.com'];
const plaintext = (dir: string) => fs.readdirSync(dir).filter(n => n !== 'google-data.json').map(n => {
  const p = path.join(dir, n); return fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : '';
}).join('\n');

describe('fixture', () => {
  it('is valid workspace data', () => expect(controlAppData(workspace())).toBe(true));
});

describe('encrypted envelope', () => {
  it('never produces plaintext and reports each failure mode', () => {
    expect(seal(unavailableCipher, { a: 1 })).toBeNull();
    expect(seal(failingEncrypt, { a: 1 })).toBeNull();
    const sealed = seal(cipher, { a: 'SECRET' })!;
    expect(sealed).not.toContain('SECRET');
    expect(open(cipher, sealed)).toEqual({ status: 'ok', value: { a: 'SECRET' } });
    expect(open(unavailableCipher, sealed)).toEqual({ status: 'locked' });
    expect(open(otherKey, sealed)).toEqual({ status: 'unreadable' });
    expect(open(cipher, '{"a":1}')).toEqual({ status: 'plain', value: { a: 1 } });
    expect(open(cipher, 'not json')).toEqual({ status: 'unreadable' });
  });
});

describe('workspace split', () => {
  it('round-trips Google records and copied titles at their original positions', () => {
    const data = workspace();
    const { base, sidecar } = splitGoogleData(data);
    const baseText = JSON.stringify(base);
    for (const secret of SECRETS) expect(baseText).not.toContain(secret);
    expect(base.tasks.map(t => t.id)).toEqual(['local-task', 'child', 'local-task-2']);
    expect(mergeGoogleData(base, sidecar)).toEqual(data);
    expect(splitGoogleData(base).sidecar.fields).toBeUndefined();
  });

  it('covers a Planner block whose own task syncs with Google Tasks', () => {
    const data = workspace();
    data.plans[today].blocks.push(block('mirrored', { kind: 'task', modeName: 'SECRET_TASK_TITLE' }));
    data.tasks.push(task('mirrored-task', { title: 'SECRET_TASK_TITLE', source: 'calendar', sourceId: 'mirrored', googleTask: link }));
    const { base, sidecar } = splitGoogleData(data);
    expect(JSON.stringify(base)).not.toContain('SECRET_TASK_TITLE');
    expect(JSON.stringify(buildWidgetState(data))).not.toContain('SECRET_TASK_TITLE');
    expect(mergeGoogleData(base, sidecar)).toEqual(data);
  });

  it('keeps a new name given to a block while its Google name was locked', () => {
    const { base, sidecar } = splitGoogleData(workspace());
    base.plans[today].blocks.find(b => b.id === 'cycle-1')!.modeName = 'My name';
    const merged = mergeGoogleData(base, sidecar).plans[today].blocks;
    expect(merged.find(b => b.id === 'cycle-1')).toMatchObject({ modeName: 'My name', taskTitle: 'SECRET_TASK_TITLE' });
  });

  it('never shows a Google name in the widget file', () => {
    const state = buildWidgetState(workspace());
    for (const secret of SECRETS) expect(JSON.stringify(state)).not.toContain(secret);
    expect(state.today.blocks.find(b => b.id === 'cycle-1')).toMatchObject({ title: 'Google task', modeName: '' });
    expect(state.today.blocks.find(b => b.id === 'local-1')?.title).toBe('My own block');
  });

  it('keeps only the Google task marker from raw events', () => {
    expect(minimizeGoogleRaw(JSON.stringify({ kind: 'calendar#event', attendees: [{ email: 'a@b' }] }))).toBeUndefined();
    expect(minimizeGoogleRaw(JSON.stringify({ eventType: 'task', taskId: 't1', organizer: { email: 'a@b' } })))
      .toBe(JSON.stringify({ eventType: 'task', taskId: 't1' }));
    expect(minimizeGoogleRaw('broken')).toBeUndefined();
  });
});

describe('LocalStore save scheduling', () => {
  it('flushes the latest snapshot after a task count change and still batches ordinary saves', () => {
    vi.useFakeTimers();
    try {
      const dir = tmp();
      const store = new LocalStore(dir);
      store.unlock(cipher);
      const read = () => JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
      const data = store.get();
      data.tasks.push(task('first'));
      expect(store.save(data)).toBe(true);
      data.tasks[0].title = 'latest';
      expect(store.save(data)).toBe(true);
      expect(read().tasks).toHaveLength(0);
      vi.advanceTimersByTime(1);
      expect(read().tasks[0].title).toBe('latest');
      data.tasks[0].title = 'ordinary edit';
      expect(store.save(data)).toBe(true);
      vi.advanceTimersByTime(100);
      expect(read().tasks[0].title).toBe('latest');
      data.tasks = [];
      expect(store.save(data)).toBe(true);
      vi.advanceTimersByTime(1);
      expect(read().tasks).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('LocalStore encryption at rest', () => {
  const legacy = (dir: string, data = workspace()) => fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data));

  it('migrates plaintext Google data into the encrypted file and keeps everything else', () => {
    const dir = tmp();
    legacy(dir);
    const store = new LocalStore(dir);
    expect(store.unlock(cipher)).toBe('ok');
    const text = plaintext(dir);
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(fs.readFileSync(path.join(dir, 'google-data.json'), 'utf8')).not.toContain('SECRET');
    const expected = workspace();
    delete expected.plans[today].blocks[1].googleRaw; // minimized: plain calendar events keep no raw payload
    const pick = (d: ControlAppData) => ({ tasks: d.tasks, plans: d.plans, notes: d.notes, sessions: d.sessions, q: d.googleTaskDeletions });
    expect(pick(store.get())).toEqual(pick(expected));
    const reopened = new LocalStore(dir);
    expect(reopened.unlock(cipher)).toBe('ok');
    expect(pick(reopened.get())).toEqual(pick(expected));
    expect(reopened.get().settings.googleCalendar.userEmail).toBe('legacy-workspace@example.com');
  });

  it('does not touch the OS key store when there is no Google data', () => {
    const dir = tmp();
    const data = structuredClone(INITIAL_APP_DATA);
    legacy(dir, data);
    const probe = { encrypt: vi.fn(), decrypt: vi.fn(), get secure(): boolean { throw new Error('touched'); } } as unknown as Cipher;
    expect(new LocalStore(dir).unlock(probe)).toBe('none');
  });

  it('without encryption writes no new Google data and keeps legacy copies unchanged', () => {
    const dir = tmp();
    legacy(dir);
    const store = new LocalStore(dir);
    expect(store.unlock(unavailableCipher)).toBe('locked');
    const edited = store.get();
    edited.tasks = edited.tasks.map(t => t.id === 'gtask-1' ? { ...t, title: 'NEW_GOOGLE_TITLE' } : t);
    edited.plans[today].blocks.push(block('gcal-new', { source: 'google', modeName: 'NEW_GOOGLE_EVENT' }));
    expect(store.commit(edited)).toBe(true);
    const text = fs.readFileSync(path.join(dir, 'data.json'), 'utf8');
    expect(text).not.toContain('NEW_GOOGLE_TITLE');
    expect(text).not.toContain('NEW_GOOGLE_EVENT');
    expect(text).toContain('SECRET_TASK_TITLE'); // the pre-existing copy is preserved, not lost
    expect(fs.existsSync(path.join(dir, 'google-data.json'))).toBe(false);
  });

  it('restores a backup only after keeping a safety copy without Google data', () => {
    const dir = tmp();
    legacy(dir);
    const store = new LocalStore(dir);
    expect(store.unlock(cipher)).toBe('ok');
    const next = { ...structuredClone(INITIAL_APP_DATA), tasks: [task('from-backup')] };
    expect(store.restore(next)).toBe(true);
    const copies = fs.readdirSync(path.join(dir, 'backups'));
    expect(copies).toHaveLength(1);
    const copy = fs.readFileSync(path.join(dir, 'backups', copies[0]), 'utf8');
    for (const secret of SECRETS) expect(copy).not.toContain(secret);
    expect(JSON.parse(copy).tasks.map((item: TaskItem) => item.id)).toContain('local-task');
    const reopened = new LocalStore(dir);
    reopened.unlock(cipher);
    expect(reopened.get().tasks.map(item => item.id)).toEqual(['from-backup']);
  });

  it('leaves the workspace alone when a restore is invalid or cannot be written', () => {
    const dir = tmp();
    legacy(dir);
    const store = new LocalStore(dir);
    store.unlock(cipher);
    const ids = store.get().tasks.map(item => item.id);
    expect(store.restore({ tasks: 'broken' } as never)).toBe(false);
    expect(fs.existsSync(path.join(dir, 'backups'))).toBe(false);
    failedWrite.file = path.join(dir, 'data.json');
    try { expect(store.restore(structuredClone(INITIAL_APP_DATA))).toBe(false); }
    finally { failedWrite.file = ''; }
    fs.rmSync(path.join(dir, 'backups'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'backups'), 'not a folder');
    expect(store.restore(structuredClone(INITIAL_APP_DATA))).toBe(false);
    expect(store.get().tasks.map(item => item.id)).toEqual(ids);
    const reopened = new LocalStore(dir);
    reopened.unlock(cipher);
    expect(reopened.get().tasks.map(item => item.id)).toEqual(ids);
  });

  it('stops writing Google data if encryption fails, keeping the last encrypted copy', () => {
    const dir = tmp();
    legacy(dir);
    expect(new LocalStore(dir).unlock(cipher)).toBe('ok');
    const sealedBefore = fs.readFileSync(path.join(dir, 'google-data.json'), 'utf8');
    const store = new LocalStore(dir);
    expect(store.unlock(failingEncrypt)).toBe('ok');
    const data = store.get();
    data.plans[today].blocks.push(block('gcal-new', { source: 'google', modeName: 'NEW_GOOGLE_EVENT' }));
    expect(store.commit(data)).toBe(true);
    expect(store.googleDataState).toBe('locked');
    expect(plaintext(dir)).not.toContain('NEW_GOOGLE_EVENT');
    expect(fs.readFileSync(path.join(dir, 'google-data.json'), 'utf8')).toBe(sealedBefore);
  });

  it('rejects a Google apply when encryption fails before either snapshot is saved', () => {
    const dir = tmp();
    legacy(dir);
    expect(new LocalStore(dir).unlock(cipher)).toBe('ok');
    const googleFile = path.join(dir, 'google-data.json');
    const encrypted = fs.readFileSync(googleFile, 'utf8');
    const base = plaintext(dir);
    const store = new LocalStore(dir);
    expect(store.unlock(failingEncrypt)).toBe('ok');
    const before = store.get();
    const update = store.get();
    update.plans[today].blocks.push(block('gcal-new', { source: 'google', modeName: 'NEW_GOOGLE_EVENT' }));

    expect(store.commitGoogleChanges(update)).toBe(false);
    expect(store.get()).toEqual(before);
    expect(fs.readFileSync(googleFile, 'utf8')).toBe(encrypted);
    expect(plaintext(dir)).toBe(base);
  });

  it('preserves legacy records when encryption fails during the first upgrade', () => {
    const dir = tmp();
    legacy(dir);
    expect(new LocalStore(dir).unlock(failingEncrypt)).toBe('locked');
    expect(fs.existsSync(path.join(dir, 'google-data.json'))).toBe(false);

    const restarted = new LocalStore(dir);
    expect(restarted.unlock(cipher)).toBe('ok');
    expect(restarted.get().tasks.find(t => t.id === 'gtask-1')?.title).toBe('SECRET_TASK_TITLE');
    for (const secret of SECRETS) expect(plaintext(dir)).not.toContain(secret);
  });

  it('opens the previous paired snapshot when the base rename fails after staging new Google data', () => {
    const dir = tmp();
    legacy(dir);
    const store = new LocalStore(dir);
    expect(store.unlock(cipher)).toBe('ok');
    const before = store.get();
    const update = store.get();
    const date = '2026-11-05';
    update.plans[date] = {
      date, goals: [], timeWindows: [], isApproved: true, updatedAt: '2026-11-05T10:00:00Z',
      blocks: [block('gcal-new', { date, source: 'google' })],
    };

    failedWrite.file = path.join(dir, 'data.json');
    try {
      expect(store.commitGoogleChanges(update)).toBe(false);
    } finally {
      failedWrite.file = '';
    }
    expect(store.get()).toEqual(before);
    const reopened = new LocalStore(dir);
    expect(reopened.unlock(cipher)).toBe('ok');
    expect(reopened.get()).toEqual(before);
    expect(reopened.commitGoogleChanges(update)).toBe(true);
    const committed = new LocalStore(dir);
    expect(committed.unlock(cipher)).toBe('ok');
    expect(committed.get()).toEqual(update);
  });

  it('removes the sync email and obsolete slot while preserving encrypted titles in history and notes', () => {
    const dir = tmp();
    legacy(dir);
    const store = new LocalStore(dir);
    expect(store.unlock(cipher)).toBe('ok');
    expect(store.commitGoogleChanges(applyRemoval(store.get()))).toBe(true);
    expect(store.discardGoogleData()).toBe(true);

    const reopened = new LocalStore(dir);
    expect(reopened.unlock(cipher)).toBe('ok');
    const data = reopened.get();
    expect(data.settings.googleCalendar.userEmail).toBeUndefined();
    expect(data.notes?.[0].taskTitle).toBe('SECRET_TASK_TITLE');
    expect(data.sessions[0].taskTitles).toEqual(['SECRET_TASK_TITLE']);
    expect(hasSyncedGoogleData(data)).toBe(false);
    expect(fs.readdirSync(dir).filter(name => /^google-data.*\.json$/.test(name))).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, 'data.json'), 'utf8')).not.toContain('SECRET_TASK_TITLE');
  });

  it('never overwrites an encrypted file it cannot decrypt', () => {
    const dir = tmp();
    legacy(dir);
    expect(new LocalStore(dir).unlock(cipher)).toBe('ok');
    const sealedBefore = fs.readFileSync(path.join(dir, 'google-data.json'), 'utf8');
    const store = new LocalStore(dir);
    expect(store.unlock(otherKey)).toBe('unreadable');
    const data = store.get();
    data.plans[today].blocks.push(block('gcal-new', { source: 'google', modeName: 'NEW_GOOGLE_EVENT' }));
    expect(store.commit(data)).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'google-data.json'), 'utf8')).toBe(sealedBefore);
    expect(plaintext(dir)).not.toContain('NEW_GOOGLE_EVENT');
    expect(store.get().tasks.map(t => t.id)).toEqual(['local-task', 'child', 'local-task-2']);
  });
});

/** Apply removal batches exactly as the renderer does. */
function applyRemoval(data: ControlAppData): ControlAppData {
  for (let i = 0; i < 50; i++) {
    const mutations = localGoogleRemoval(data, `remove-${i}`);
    if (!mutations) return data;
    const tasks = applyGoogleTaskChanges(data, mutations);
    expect(tasks).not.toBeNull();
    data = applyMutationsToData(tasks!, mutations);
  }
  throw new Error('removal did not converge');
}

describe('removing local Google data', () => {
  it('removes Google records, keeps Control items without links, and drops queued Google deletions', () => {
    const after = applyRemoval(workspace());
    expect(hasSyncedGoogleData(after)).toBe(false);
    expect(after.tasks.map(t => t.id)).toEqual(['local-task', 'pushed-task', 'child', 'local-task-2']);
    expect(after.tasks.find(t => t.id === 'pushed-task')!.googleTask).toBeUndefined();
    expect(after.tasks.find(t => t.id === 'child')!.parentTaskId).toBeUndefined();
    const blocks = after.plans[today].blocks;
    expect(blocks.map(b => b.id)).toEqual(['local-1', 'pushed-1', 'cycle-1']);
    expect(blocks.find(b => b.id === 'pushed-1')!.googleCalendarEventId).toBeUndefined();
    expect(blocks.find(b => b.id === 'pushed-1')!.googleEventETag).toBeUndefined();
    expect(after.googleTaskDeletions ?? []).toEqual([]);
  });

  it('works in bounded batches for large workspaces', () => {
    const data = workspace();
    for (let i = 0; i < 250; i++) data.tasks.push(task(`gtask-bulk-${i}`, { googleTask: { ...link, remoteId: `b${i}` } }));
    const first = localGoogleRemoval(data, 'r')!;
    expect(first.taskChanges!.length).toBeLessThanOrEqual(100);
    expect(hasSyncedGoogleData(applyRemoval(data))).toBe(false);
  });
});

describe('Google sync service: disconnect actions, revocation and isolation', () => {
  function setup(initial: ControlAppData, localDataState: () => 'ok' | 'unreadable' = () => 'ok', paused = () => false) {
    const dir = tmp();
    let data = structuredClone(initial);
    const discardLocalData = vi.fn(() => true);
    const http = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      void _init;
      const url = String(input);
      return url.includes('/revoke') ? new Response('{}') : Response.json({ items: [], nextSyncToken: 'cursor' });
    });
    let service: GoogleSyncService;
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, mutations: GoogleApplyMutations) => {
          if (channel !== 'control:google:apply') return;
          const tasks = applyGoogleTaskChanges(data, mutations);
          if (tasks) data = applyMutationsToData(tasks, mutations);
          const waiter = (service as unknown as { applyWaiters: Map<string, { resolve: (r: unknown) => void; timer: NodeJS.Timeout }> })
            .applyWaiters.get(mutations.requestId)!;
          clearTimeout(waiter.timer);
          waiter.resolve({ success: !!tasks });
        },
      },
    };
    service = new GoogleSyncService({
      getWindow: () => win as never, getData: () => structuredClone(data), dataDir: dir,
      env: { GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com' }, fetchFn: http as unknown as typeof fetch,
      localDataState, discardLocalData, paused,
    });
    return { service, http, dir, discardLocalData, data: () => data };
  }
  const connection = {
    tokens: { accountId: '111', scope: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly openid email',
      accessToken: 'fake-access', refreshToken: 'fake-refresh', expiresAt: Date.now() + 3_600_000, obtainedAt: new Date().toISOString() },
    email: 'test@example.com',
  };
  const googleWrites = (http: ReturnType<typeof setup>['http']) => http.mock.calls.filter(([url, init]) =>
    String(url).includes('googleapis.com') && !String(url).includes('/revoke') && init?.method && init.method !== 'GET');

  it('stores sync state encrypted', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(structuredClone(connection));
    const { service, dir } = setup(INITIAL_APP_DATA);
    expect((await service.connect(false)).success).toBe(true);
    const text = fs.readFileSync(path.join(dir, 'google-sync', 'state.json'), 'utf8');
    expect(text).not.toContain('test@example.com');
    expect(new SyncStateStore(path.join(dir, 'google-sync', 'state.json'), { cipher }).load().userEmail).toBe('test@example.com');
    expect(fs.readFileSync(path.join(dir, 'google-tokens.json'), 'utf8')).not.toContain('fake-refresh');
  });

  it('unlinks events missing from a restored backup instead of deleting them in Google', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(structuredClone(connection));
    const { service, dir } = setup(INITIAL_APP_DATA);
    await service.connect(false);
    const states = (service as unknown as { stateStore: SyncStateStore }).stateStore;
    const mapping = (localId: string) => ({ localId, googleEventId: `e-${localId}`, calendarId: 'primary', date: today, contentHash: 'h' });
    const op = (localId: string, kind: 'update' | 'delete') => ({
      id: `${kind}-${localId}`, kind, localId, attempts: 0, nextAttemptAt: 0, createdAt: today, updatedAt: today,
    });
    const linked = {
      ...states.load(), cursors: { primary: { syncToken: 'token' } },
      mappings: { kept: mapping('kept'), newer: mapping('newer') },
      googleToLocal: { 'e-kept': 'kept', 'e-newer': 'newer' },
      ops: [op('kept', 'delete'), op('newer', 'update'), op('asked', 'delete')],
    };
    states.commit(linked);
    const backup = structuredClone(INITIAL_APP_DATA);
    backup.plans = { [today]: { date: today, goals: [], timeWindows: [], isApproved: true, updatedAt: '', blocks: [block('kept')] } };

    expect(service.restoring(backup, () => false)).toBe(false);
    expect(states.load()).toEqual(linked);
    expect(service.restoring(backup, () => true)).toBe(true);
    const saved = new SyncStateStore(path.join(dir, 'google-sync', 'state.json'), { cipher }).load();
    expect(Object.keys(saved.mappings)).toEqual(['kept']);
    expect(saved.googleToLocal).toEqual({ 'e-kept': 'kept' });
    expect(saved.ops.map(item => item.id)).toEqual(['delete-asked']);
    expect(saved.cursors).toEqual({});
  });

  it('contacts Google for nothing while recovered data is unconfirmed', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(structuredClone(connection));
    let paused = false;
    const { service, http } = setup(INITIAL_APP_DATA, undefined, () => paused);
    await service.connect(false);
    http.mockClear();
    paused = true;
    expect((await service.syncNow()).success).toBe(false);
    expect((await service.resolveRemovals(true)).success).toBe(false);
    expect(http).not.toHaveBeenCalled();
    paused = false;
    expect((await service.syncNow()).success).toBe(true);
  });

  it('asks after many linked items disappear, and can bring them back without deleting', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(structuredClone(connection));
    const { service, http } = setup(INITIAL_APP_DATA);
    await service.connect(false);
    await service.syncNow();
    const states = (service as unknown as { stateStore: SyncStateStore }).stateStore;
    const ids = ['1', '2', '3', '4', '5', '6'];
    states.commit({
      ...states.load(),
      mappings: Object.fromEntries(ids.map(id => [id, { localId: id, googleEventId: `e-${id}`, calendarId: 'primary', date: today, contentHash: 'h' }])),
      googleToLocal: Object.fromEntries(ids.map(id => [`e-${id}`, id])),
    });
    expect((await service.syncNow()).success).toBe(false);
    expect(service.getStatus().lastErrorCode).toBe('mass_deletion');
    http.mockClear();
    expect(await service.resolveRemovals(false)).toEqual({ success: true });
    expect(googleWrites(http)).toEqual([]);
    // A full listing was requested, which brings the events back.
    expect(http.mock.calls.some(([url]) => String(url).includes('/events') && !String(url).includes('syncToken'))).toBe(true);
    expect(service.getStatus().lastErrorCode).toBeUndefined();
  });

  it('Disconnect revokes and keeps local data; nothing is written to Google', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(structuredClone(connection));
    const { service, http, dir, data, discardLocalData } = setup(workspace());
    expect((await service.connect(false)).success).toBe(true);
    expect((await service.disconnect()).success).toBe(true);
    expect(http.mock.calls.some(([url]) => String(url) === 'https://oauth2.googleapis.com/revoke')).toBe(true);
    expect(fs.existsSync(path.join(dir, 'google-tokens.json'))).toBe(false);
    expect(hasSyncedGoogleData(data())).toBe(true);
    expect(discardLocalData).not.toHaveBeenCalled();
    expect(service.getStatus().localData).toBe('present');
    expect(googleWrites(http)).toEqual([]);
  });

  it('Disconnect and remove local data clears local copies and state, and never writes to Google', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(structuredClone(connection));
    const { service, http, dir, data, discardLocalData } = setup(workspace());
    expect((await service.connect(false)).success).toBe(true);
    expect(await service.disconnect({ removeLocalData: true })).toEqual({ success: true });
    expect(http.mock.calls.some(([url]) => String(url) === 'https://oauth2.googleapis.com/revoke')).toBe(true);
    expect(hasSyncedGoogleData(data())).toBe(false);
    expect(fs.readdirSync(path.join(dir, 'google-sync')).filter(n => n.endsWith('.json'))).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'google-tokens.json'))).toBe(false);
    expect(discardLocalData).toHaveBeenCalledTimes(1);
    expect(service.getStatus().localData).toBeUndefined();
    expect(googleWrites(http)).toEqual([]);
    // Reconnecting afterwards must not replay old deletions into Google.
    expect((await service.connect(false)).success).toBe(true);
    await service.syncNow();
    expect(googleWrites(http).filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
    expect(http.mock.calls.some(([url]) => String(url).includes('/calendar/v3/'))).toBe(true);
  });

  it('can remove local Google data after an ordinary disconnect', async () => {
    const { service, data } = setup(workspace());
    expect(service.getStatus().localData).toBe('present');
    expect((await service.disconnect({ removeLocalData: true })).success).toBe(true);
    expect(hasSyncedGoogleData(data())).toBe(false);
  });

  it('pauses sync and connection while Google data cannot be decrypted', async () => {
    const authorize = vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(structuredClone(connection));
    const { service } = setup(INITIAL_APP_DATA, () => 'unreadable');
    const result = await service.connect(false);
    expect(result.success).toBe(false);
    expect(result.error).toContain('cannot be decrypted');
    expect(authorize).not.toHaveBeenCalled();
    expect(service.getStatus().localData).toBe('unreadable');
  });
});

describe('isolation of Google-derived data', () => {
  const projectId = '06318274-545a-4c94-9d61-41143d0e35fd';
  it('never lists or changes Google tasks through Spazio, even if linked earlier', () => {
    const data = workspace();
    data.tasks = data.tasks.map(t => t.id === 'pushed-task' || t.id === 'local-task' ? { ...t, spazioProjectId: projectId } : t);
    const listed = spazioTaskList(data, { version: 1, action: 'list', projectId }).tasks!.map(t => t.id);
    expect(listed).toEqual(['local-task']);
    const candidates = spazioTaskList(data, { version: 1, action: 'candidates', projectId, query: '' }).tasks!.map(t => t.id);
    expect(candidates).not.toContain('gtask-1');
    expect(candidates).not.toContain('mirror');
    const pushed = data.tasks.find(t => t.id === 'pushed-task')!;
    const rename = mutateSpazioTasks(data, { version: 1, action: 'rename', projectId, taskId: pushed.id, revision: spazioRevision(pushed), title: 'x' });
    expect(rename.reply.ok).toBe(false);
    expect(rename.tasks).toBeUndefined();
  });

  it('keeps Google titles out of the plaintext widget snapshot', () => {
    const data = workspace();
    data.activeSession = { ...(data.activeSession ?? {}), activeTaskId: 'gtask-1' } as ControlAppData['activeSession'];
    const state = JSON.stringify(buildWidgetState(data));
    expect(state).not.toContain('SECRET_EVENT_TITLE');
    expect(state).not.toContain('SECRET_TASK_TITLE');
    expect(buildWidgetState(data).note?.taskTitle).toBe('Google task');
    expect(state).toContain('Calendar event');
    expect(state).toContain('My own block');
  });
});

describe('sync state storage', () => {
  const file = (dir: string) => path.join(dir, 'google-sync', 'state.json');
  const legacyState = (dir: string) => {
    const store = new SyncStateStore(file(dir));
    store.commit({ ...store.load(), accountId: '111', userEmail: 'legacy@example.com' });
  };

  it('re-saves legacy plaintext state encrypted', () => {
    const dir = tmp();
    legacyState(dir);
    expect(new SyncStateStore(file(dir), { cipher }).load().userEmail).toBe('legacy@example.com');
    expect(fs.readFileSync(file(dir), 'utf8')).not.toContain('legacy@example.com');
  });

  it('refuses to write state without encryption and leaves files it cannot read untouched', () => {
    const dir = tmp();
    legacyState(dir);
    const before = fs.readFileSync(file(dir), 'utf8');
    const plain = new SyncStateStore(file(dir), { cipher: unavailableCipher });
    expect(plain.load().userEmail).toBe('legacy@example.com');
    expect(() => plain.commit({ ...plain.load(), userEmail: 'new@example.com' })).toThrow(/encrypt/);
    expect(fs.readFileSync(file(dir), 'utf8')).toBe(before);

    new SyncStateStore(file(dir), { cipher }).load(); // encrypt it
    const sealed = fs.readFileSync(file(dir), 'utf8');
    const wrongKey = new SyncStateStore(file(dir), { cipher: otherKey });
    expect(wrongKey.unreadable).toBe(true);
    expect(() => wrongKey.commit(wrongKey.load())).toThrow();
    wrongKey.save(wrongKey.load());
    expect(fs.readFileSync(file(dir), 'utf8')).toBe(sealed);
  });
});
