import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_SCOPES, GOOGLE_TASKS_SCOPE } from '../services/electron/google/credentials';
import { OAuthFlow } from '../services/electron/google/oauth';
import { GoogleSyncService } from '../services/electron/google/service';
import { SyncStateStore } from '../services/electron/google/state';
import type { ControlAppData } from '../src/desktop/types';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';

vi.mock('electron', () => ({
  // A reversible stand-in for the OS credential service; production uses Electron's safeStorage.
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, 'utf8').reverse(),
    decryptString: (value: Buffer) => Buffer.from(value).reverse().toString('utf8'),
  },
  shell: { openExternal: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

const tempDirs: string[] = [];
function fakeConnection(scope = GOOGLE_SCOPES, accountId = '111') {
  return {
    tokens: {
      accountId, scope, accessToken: 'fake-access', refreshToken: 'fake-refresh',
      expiresAt: Date.now() + 3_600_000, obtainedAt: new Date().toISOString(),
    },
    email: `test-${accountId}@example.com`,
  };
}

// Same transform as the mocked safeStorage, so tests can read the encrypted state.
const testCipher = { secure: true, encrypt: (b: Buffer) => Buffer.from(b).reverse(), decrypt: (b: Buffer) => Buffer.from(b).reverse() };

function createService(fetchFn: typeof fetch, data: ControlAppData = INITIAL_APP_DATA) {
  const path = mkdtempSync(join(tmpdir(), 'control-google-sync-test-'));
  tempDirs.push(path);
  const settings = { getWindow: () => null, getData: () => structuredClone(data),
    dataDir: path, env: { GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com' }, fetchFn };
  const restart = () => new GoogleSyncService(settings);
  return { service: restart(), restart, dataDir: path, state: new SyncStateStore(join(path, 'google-sync', 'state.json'), { cipher: testCipher }) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const path of tempDirs.splice(0)) rmSync(path, { recursive: true, force: true });
});

const calendarReply = () => Response.json({ items: [], nextSyncToken: 'initial-calendar-cursor' });

describe('Google integration account and consent', () => {
  it('defers access to encrypted storage until there are credentials', async () => {
    const checkEncryption = vi.spyOn(safeStorage, 'isEncryptionAvailable');
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection());
    const { service } = createService(async () => calendarReply());
    expect(service.getStatus().connected).toBe(false);
    service.start();
    try {
      expect(checkEncryption).not.toHaveBeenCalled();
      expect(await service.connect()).toEqual({ success: true });
      expect(checkEncryption).toHaveBeenCalledTimes(1);
    } finally {
      service.stop();
    }
  });

  it('refuses to store Google credentials when the OS cannot encrypt them', async () => {
    vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(false);
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection());
    const { service, dataDir } = createService(async () => calendarReply());
    const result = await service.connect();
    expect(result).toMatchObject({ success: false });
    expect(result.error).toContain('could not encrypt');
    expect(service.getStatus().connected).toBe(false);
    expect(existsSync(`${dataDir}/google-tokens.json`)).toBe(false);
  });

  it('requests both permissions on first connect and shows list choices after one grant', async () => {
    const oauth = vi.spyOn(OAuthFlow.prototype, 'authorize')
      .mockResolvedValue(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const http = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/users/@me/lists')) return Response.json({ items: [{ id: 'my-list', title: 'My list' }] });
      return url.hostname === 'tasks.googleapis.com' ? Response.json({ items: [] }) : calendarReply();
    });
    const { service } = createService(http);
    expect(await service.connect()).toEqual({ success: true });
    expect(oauth.mock.calls).toEqual([[true]]);
    expect(await service.syncNow()).toMatchObject({ success: true });
    expect(service.getStatus()).toMatchObject({
      calendarEnabled: true,
      tasks: { authorized: true, enabled: true, selectedListIds: ['my-list'], lists: [{ id: 'my-list', title: 'My list' }] },
    });
  });

  it('connects Calendar when Tasks is unchecked in the first consent prompt', async () => {
    const oauth = vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection());
    const { service } = createService(async () => calendarReply());
    expect(await service.connect()).toEqual({ success: true });
    expect(oauth.mock.calls).toEqual([[true]]);
    expect(await service.syncNow()).toMatchObject({ success: true });
    expect(service.getStatus()).toMatchObject({ connected: true, calendarEnabled: true, tasks: { authorized: false, enabled: false } });
  });

  it('preserves Calendar tokens when the extra Tasks grant is declined; reauthorizes and persists preferences', async () => {
    const oauth = vi.spyOn(OAuthFlow.prototype, 'authorize')
      .mockResolvedValueOnce(fakeConnection())
      .mockResolvedValueOnce(fakeConnection())
      .mockResolvedValueOnce(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const http = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/users/@me/lists')) return Response.json({ items: [{ id: 'my-list', title: 'My list' }] });
      return url.hostname === 'tasks.googleapis.com' ? Response.json({ items: [] }) : calendarReply();
    });
    const { service, restart } = createService(http);
    expect(await service.connect(false)).toEqual({ success: true });
    expect(await service.connect(true)).toMatchObject({ success: false, code: 'auth_denied' });
    expect(service.getStatus()).toMatchObject({ connected: true, calendarEnabled: true, tasks: { authorized: false } });
    expect((await service.syncNow()).success).toBe(true);
    expect(http.mock.calls.some(([url]) => new URL(String(url)).hostname === 'tasks.googleapis.com')).toBe(false);

    expect(await service.connect(true)).toEqual({ success: true });
    await service.syncNow();
    expect(service.getStatus().tasks).toMatchObject({
      authorized: true, accountId: '111', enabled: true, lists: [{ id: 'my-list', title: 'My list' }],
    });
    expect(oauth.mock.calls.map(([tasks]) => tasks)).toEqual([false, true, true]);
    expect(restart().getStatus().tasks).toMatchObject({ authorized: true, accountId: '111' });
  });

  it('keeps Calendar running when the Tasks API returns a permission error', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const http = vi.fn(async (input: RequestInfo | URL) => {
      const host = new URL(String(input)).hostname;
      if (host === 'oauth2.googleapis.com') return Response.json({ access_token: 'refreshed', expires_in: 3600 });
      if (host === 'tasks.googleapis.com') return Response.json({ error: { errors: [{ reason: 'forbidden' }] } }, { status: 403 });
      return calendarReply();
    });
    const { service, restart, state } = createService(http);
    await service.connect(true);
    state.commit({ ...state.load(), tasksEnabled: true, taskListIds: ['selected'] });
    const running = restart();
    expect(await running.syncNow()).toMatchObject({ success: false, error: expect.stringContaining('Tasks access was denied') });
    expect(running.getStatus()).toMatchObject({ connected: true, needsReauth: false, tasks: { error: expect.stringContaining('denied') } });
    expect(http.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/events'))).toBe(true);
  });

  it('keeps a deliberately cleared list selection empty after a restart', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const http = vi.fn(async (input: RequestInfo | URL) => new URL(String(input)).pathname.endsWith('/users/@me/lists')
      ? Response.json({ items: [{ id: 'a', title: 'A' }] }) : calendarReply());
    const { service, restart, state } = createService(http);
    await service.connect();
    state.commit({ ...state.load(), calendarEnabled: false, taskListIds: [] });
    const next = restart();
    await next.syncNow();
    expect(http.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/tasks/v1/users/@me/lists']);
    expect(next.getStatus().tasks?.selectedListIds).toEqual([]);
  });

  it('reports pending native deletions when the task list is deselected', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const { service, state, restart } = createService(async () => Response.json({ items: [{ id: 'a', title: 'A' }] }), {
      ...INITIAL_APP_DATA,
      googleTaskDeletions: [{ localId: 'task', link: { accountId: '111', listId: 'a', remoteId: 'remote' } }],
    });
    await service.connect();
    state.commit({ ...state.load(), calendarEnabled: false, taskListIds: [] });
    const running = restart();
    expect(running.getStatus().pendingOps).toBe(1);
    expect(await running.syncNow()).toMatchObject({ success: false, error: expect.stringContaining('deletions are pending') });
  });

  it('runs scheduled Tasks sync while Calendar background sync is off, even with repeated saves', async () => {
    vi.useFakeTimers();
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const data = structuredClone(INITIAL_APP_DATA);
    data.settings.googleCalendar.autoSync = false;
    const http = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname !== 'tasks.googleapis.com') return calendarReply();
      return Response.json({ items: url.pathname.endsWith('/users/@me/lists') ? [{ id: 'a', title: 'A' }] : [] });
    });
    const { service } = createService(http, data);
    await service.connect();
    service.start();
    try {
      for (let i = 0; i < 4; i++) {
        service.onLocalDataSaved();
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(http.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/tasks/v1/users/@me/lists', '/tasks/v1/lists/a/tasks']);
      expect(service.getStatus().tasks?.lastSyncedAt).toBeDefined();
      expect((await service.syncNow()).success).toBe(true);
      expect(http.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/events'))).toBe(true);
    } finally {
      service.stop();
    }
  });

  it('runs Tasks independently of Calendar and only reads selected lists', async () => {
    vi.spyOn(OAuthFlow.prototype, 'authorize').mockResolvedValue(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const http = vi.fn(async (input: RequestInfo | URL) => new URL(String(input)).pathname.endsWith('/users/@me/lists')
      ? Response.json({ items: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] })
      : Response.json({ items: [] }));
    const { service, restart, state } = createService(http);
    await service.connect(true);
    state.commit({ ...state.load(), calendarEnabled: false, tasksEnabled: true, taskListIds: ['b'] });
    expect(await restart().syncNow()).toMatchObject({ success: true });
    expect(http.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/tasks/v1/users/@me/lists', '/tasks/v1/lists/b/tasks']);
  });

  it('isolates preferences, cursors and pending Calendar operations across account switches', async () => {
    const oauth = vi.spyOn(OAuthFlow.prototype, 'authorize')
      .mockResolvedValueOnce(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`))
      .mockResolvedValueOnce(fakeConnection(GOOGLE_SCOPES, '222'))
      .mockResolvedValueOnce(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`));
    const http = vi.fn(async () => calendarReply());
    const { service, restart, state } = createService(http);
    await service.connect(true);
    state.commit({ ...state.load(), tasksEnabled: true, taskListIds: ['old-list'], targetCalendarId: 'old-calendar' });
    const old = restart();
    expect((await old.disconnect()).success).toBe(true);
    expect((await old.connect()).success).toBe(true);
    expect(old.getStatus()).toMatchObject({ calendarId: 'primary', tasks: { accountId: '222', enabled: false, selectedListIds: [] } });
    await old.disconnect();
    await old.connect(true);
    expect(old.getStatus()).toMatchObject({ calendarId: 'old-calendar', tasks: { accountId: '111', enabled: true, selectedListIds: ['old-list'] } });
    expect(oauth.mock.calls.map(([tasks]) => tasks)).toEqual([true, true, true]);
  });
});
