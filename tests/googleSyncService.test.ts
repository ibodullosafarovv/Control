import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_SCOPES, GOOGLE_TASKS_SCOPE } from '../electron/google/credentials';
import { OAuthFlow } from '../electron/google/oauth';
import { GoogleSyncService } from '../electron/google/service';
import { SyncStateStore } from '../electron/google/state';
import type { ControlAppData } from '../src/types';
import { INITIAL_APP_DATA } from '../src/services/defaultData';

vi.mock('electron', () => ({
  safeStorage: { isEncryptionAvailable: () => false },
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

function createService(fetchFn: typeof fetch, data: ControlAppData = INITIAL_APP_DATA) {
  const path = mkdtempSync(join(tmpdir(), 'control-google-sync-test-'));
  tempDirs.push(path);
  const settings = { getWindow: () => null, getData: () => structuredClone(data),
    dataDir: path, env: { GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com' }, fetchFn };
  const restart = () => new GoogleSyncService(settings);
  return { service: restart(), restart, state: new SyncStateStore(join(path, 'google-sync', 'state.json')) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const path of tempDirs.splice(0)) rmSync(path, { recursive: true, force: true });
});

const calendarReply = () => Response.json({ items: [], nextSyncToken: 'initial-calendar-cursor' });

describe('Google integration account and consent', () => {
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

  it('authorizes task times for the already-connected account and leaves date-only sync available after a denial', async () => {
    const oauth = vi.spyOn(OAuthFlow.prototype, 'authorize')
      .mockResolvedValueOnce(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`))
      .mockResolvedValueOnce(fakeConnection(GOOGLE_TASKS_SCOPE, '222'))
      .mockResolvedValueOnce(fakeConnection('openid email'))
      .mockResolvedValueOnce(fakeConnection(GOOGLE_TASKS_SCOPE))
      .mockResolvedValueOnce(fakeConnection(GOOGLE_TASKS_SCOPE));
    let mcpAllowed = false;
    const http = vi.fn(async (input: RequestInfo | URL, req?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'tasksmcp.googleapis.com') {
        if (!mcpAllowed) return Response.json({
          error: { details: [{ domain: 'googleapis.com', reason: 'SERVICE_DISABLED', metadata: { consumer: 'private-project' } }] },
        }, { status: 403 });
        const request = JSON.parse(String(req?.body));
        return Response.json({ jsonrpc: '2.0', id: request.id, result: { structuredContent: {} } });
      }
      if (url.pathname.endsWith('/users/@me/lists')) return Response.json({ items: [{ id: 'a', title: 'A' }] });
      return url.hostname === 'tasks.googleapis.com' ? Response.json({ items: [] }) : calendarReply();
    });
    const { service, restart } = createService(http);
    const clientId = 'times.apps.googleusercontent.com';
    expect(await service.connect()).toEqual({ success: true });
    const reused = await service.connectTaskTimes('111', 'test.apps.googleusercontent.com');
    expect(reused).toMatchObject({ success: false, error: expect.stringContaining('already used for the main Google connection') });
    expect(service.getStatus().tasks?.timing?.error).toContain('already used for the main Google connection');
    expect(await service.connectTaskTimes('111', clientId)).toMatchObject({ success: false, error: expect.stringContaining('account') });
    expect(await service.connectTaskTimes('111', clientId)).toMatchObject({ success: false, error: expect.stringContaining('offline') });
    const error = 'Enable the Google Tasks MCP API in the project for your task-time OAuth client.';
    expect(await service.connectTaskTimes('111', clientId)).toMatchObject({ success: false, error });
    expect(service.getStatus()).toMatchObject({ connected: true, tasks: { timing: { connected: false, error } } });
    expect(await service.syncNow()).toMatchObject({ success: true });
    mcpAllowed = true;
    expect(await service.connectTaskTimes('111', clientId)).toEqual({ success: true });
    expect(restart().getStatus()).toMatchObject({ connected: true, tasks: { timing: { connected: true, configured: true } } });
    expect(oauth).toHaveBeenCalledTimes(5);
  });

  it('connects Calendar and Tasks, then resumes only the unfinished task-time approval', async () => {
    const oauth = vi.spyOn(OAuthFlow.prototype, 'authorize')
      .mockResolvedValueOnce(fakeConnection(`${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}`))
      .mockResolvedValue(fakeConnection(GOOGLE_TASKS_SCOPE));
    let timedAccess = false;
    const http = vi.fn(async (input: RequestInfo | URL, req?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'tasksmcp.googleapis.com') {
        const { id } = JSON.parse(String(req?.body));
        return timedAccess ? Response.json({ jsonrpc: '2.0', id, result: { structuredContent: {} } })
          : Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 });
      }
      if (url.pathname.endsWith('/users/@me/lists')) return Response.json({ items: [{ id: 'a', title: 'A' }] });
      return url.hostname === 'tasks.googleapis.com' ? Response.json({ items: [] }) : calendarReply();
    });
    const { service, restart } = createService(http);
    const options = { taskTimeClientId: 'times.apps.googleusercontent.com', taskTimeClientSecret: 'test-secret' };
    expect(await service.connectGoogle(options)).toMatchObject({ success: true, taskTimeError: expect.stringContaining('HTTP 400') });
    expect(oauth.mock.calls).toEqual([[true], []]);
    expect(await service.syncNow()).toMatchObject({ success: true });
    const resumed = restart();
    timedAccess = true;
    expect(await resumed.connectGoogle({ ...options, resume: true })).toEqual({ success: true });
    expect(oauth.mock.calls).toEqual([[true], [], []]);
    expect(restart().getStatus()).toMatchObject({ connected: true, taskTimesConfigured: true, tasks: {
      authorized: true, selectedListIds: ['a'], timing: { connected: true },
    } });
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
