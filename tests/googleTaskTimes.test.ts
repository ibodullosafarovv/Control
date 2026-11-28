import { describe, expect, it, vi } from 'vitest';
import { GoogleTaskTimesApi, type TimedTaskResource } from '../electron/google/taskTimesApi';
import { syncTaskTimes } from '../electron/google/taskTimeSync';
import { taskTimeMarker } from '../electron/google/taskTimeIdentity';
import { controlAppData, googleApplyMutations } from '../electron/ipcModels';
import type { GoogleApplyMutations, GoogleTaskFields, TaskItem } from '../src/types';
import { INITIAL_APP_DATA } from '../src/services/defaultData';
import { applyGoogleTaskChanges } from '../src/services/googleTaskData';

const day = '2026-11-28';
const timeZone = 'Asia/Tashkent';
const link = 'https://tasks.google.com/task/rest-task';
const account = 'account';
const restId = 'rest-task';
const timedId = 'mcp-task';
const list = 'selected-list';

function harness({ sameLink = true, localTime = '20:00' }: { sameLink?: boolean; localTime?: string } = {}) {
  const task: TaskItem = { id: 'control-task', title: 'Study', description: 'Notes', completed: false, order: 1,
    createdAt: '2026-11-27T00:00:00Z', googleTask: { accountId: account, listId: list, remoteId: restId },
    scheduledDate: day, scheduledTime: localTime || undefined };
  let data = { ...structuredClone(INITIAL_APP_DATA), tasks: [task] };
  const remote = { id: restId, etag: 'one', due: `${day}T00:00:00Z`, title: task.title, notes: 'Notes', webViewLink: link };
  const timed: TimedTaskResource = { id: timedId, link: sameLink ? link + '?authuser=0' : 'https://tasks.google.com/task/mcp-task',
    title: task.title, scheduledDate: day };
  const patchTask = vi.fn(async (_list: string, id: string, fields: Partial<GoogleTaskFields>, etag?: string) => {
    expect(id).toBe(restId);
    expect(etag).toBe(remote.etag);
    remote.notes = fields.description ?? remote.notes;
    remote.etag += 'x';
    return { ...remote };
  });
  const listTimedTasks = vi.fn(async (): Promise<TimedTaskResource[]> => [{ ...timed, description: remote.notes }]);
  const updateTime = vi.fn(async (id: string, time: string | null, zone: string) => {
    expect(id).toBe(timedId);
    expect(zone).toBe(timeZone);
    timed.timeZone = zone;
    timed.scheduledTime = time ? time + ':00' : '';
    return { ...timed };
  });
  const ports = {
    api: { listTimedTasks, updateTime },
    rest: { getTask: vi.fn(async () => ({ ...remote })), patchTask },
    getData: () => data, timeZone,
    apply: async (mutations: GoogleApplyMutations) => {
      expect(googleApplyMutations(mutations)).toBe(true);
      const next = applyGoogleTaskChanges(data, mutations);
      if (!next) return { success: false };
      expect(controlAppData(next)).toBe(true);
      data = next;
      return { success: true };
    },
  };
  return {
    sync: () => syncTaskTimes(ports, account, new Map([[list, [{ ...remote }]]])),
    restart: () => { data = JSON.parse(JSON.stringify(data)); },
    edit: (patch: Partial<TaskItem>) => { data.tasks = [{ ...data.tasks[0], ...patch }]; },
    get task() { return data.tasks[0]; },
    ports, remote, timed, updateTime,
  };
}

describe('Google native task times', () => {
  it('sets a time, persists its baseline through restart, and reads Google edits and clears', async () => {
    const h = harness();
    expect(await h.sync()).toBeUndefined();
    expect(h.updateTime).toHaveBeenCalledWith(timedId, '20:00', timeZone);
    expect(h.task.googleTask?.timing).toEqual({ id: timedId, date: day, time: '20:00' });
    h.restart();
    h.timed.scheduledTime = '15:30:00';
    await h.sync();
    expect(h.task.scheduledTime).toBe('15:30');
    h.timed.scheduledTime = '';
    await h.sync();
    expect(h.task.scheduledTime).toBeUndefined();
    expect(h.updateTime).toHaveBeenCalledTimes(1);
  });

  it('writes a local clear and uses a local change to resolve concurrent edits', async () => {
    const h = harness();
    await h.sync();
    h.edit({ scheduledTime: '15:15' });
    h.timed.scheduledTime = '11:00:00';
    await h.sync();
    expect(h.timed.scheduledTime).toBe('15:15:00');
    h.edit({ scheduledTime: undefined });
    await h.sync();
    expect(h.updateTime).toHaveBeenLastCalledWith(timedId, null, timeZone);
  });

  it('keeps an edit that arrives while an update is in flight', async () => {
    const h = harness();
    h.updateTime.mockImplementationOnce(async () => {
      h.edit({ scheduledTime: '09:30' });
      return { ...h.timed, scheduledTime: '20:00:00' };
    });
    await h.sync();
    expect(h.task.googleTask?.timing?.time).toBe('20:00');
    expect(h.task.scheduledTime).toBe('09:30');
    await h.sync();
    expect(h.updateTime).toHaveBeenLastCalledWith(timedId, '09:30', timeZone);
  });

  it('keeps the precise local time when the date-only API changes the day', async () => {
    const h = harness();
    await h.sync();
    h.edit({ scheduledDate: '2026-11-29' });
    h.timed.scheduledDate = '2026-11-29';
    h.timed.scheduledTime = undefined;
    await h.sync();
    expect(h.timed.scheduledTime).toBe('20:00:00');
    expect(h.task.scheduledDate).toBe('2026-11-29');
  });

  it('restores notes after proving a link between different APIs and reuses the saved binding', async () => {
    const h = harness({ sameLink: false });
    await h.sync();
    expect(h.ports.rest.patchTask).toHaveBeenNthCalledWith(1, list, restId,
      { description: 'Notes' + taskTimeMarker(account, restId) }, 'one');
    expect(h.remote.notes).toBe('Notes');
    expect(h.timed.scheduledTime).toBe('20:00:00');
    h.restart();
    h.edit({ scheduledTime: '20:01' });
    await h.sync();
    expect(h.timed.scheduledTime).toBe('20:01:00');
    expect(h.ports.rest.patchTask).toHaveBeenCalledTimes(2);
  });

  it('imports a timed task with different links by verifying its identity first', async () => {
    const h = harness({ sameLink: false, localTime: '' });
    h.timed.scheduledTime = '09:45:00';
    await h.sync();
    expect(h.task.scheduledTime).toBe('09:45');
    expect(h.remote.notes).toBe('Notes');
    expect(h.updateTime).not.toHaveBeenCalled();
  });

  it('recovers after a network failure and does not write when the identity is ambiguous', async () => {
    const h = harness({ sameLink: false });
    h.ports.api.listTimedTasks.mockResolvedValueOnce([h.timed]).mockRejectedValueOnce(new Error('Network unavailable'));
    await expect(h.sync()).rejects.toThrow('Network unavailable');
    expect(h.remote.notes).toBe('Notes');
    expect(h.task.scheduledTime).toBe('20:00');

    h.restart();
    h.ports.api.listTimedTasks.mockResolvedValueOnce([h.timed]).mockImplementationOnce(async () => {
      return [{ ...h.timed, description: h.remote.notes }, { ...h.timed, id: 'second', description: h.remote.notes }];
    });
    expect(await h.sync()).toContain('verify');
    expect(h.updateTime).not.toHaveBeenCalled();
    expect(h.remote.notes).toBe('Notes');
    await h.sync();
    expect(h.updateTime).toHaveBeenCalledOnce();
  });
});

describe('Google task times transport', () => {
  it('reports an HTTP 400 protocol rejection without exposing the raw Google response', async () => {
    const api = new GoogleTaskTimesApi({
      fetchFn: async () => Response.json({ error: {
        status: 'INVALID_ARGUMENT', message: 'Unsupported MCP-Protocol-Version for private-project.',
      } }, { status: 400 }),
      getToken: () => ({ accessToken: 'test', expiresAt: Date.now() + 900_000, obtainedAt: new Date().toISOString() }),
      getClientConfig: () => null, onAuthLost: () => undefined, saveToken: () => undefined,
    });
    await expect(api.checkAccess()).rejects.toMatchObject({
      status: 400, kind: 'permanent', message: 'Google rejected the protocol version for the task-time request (HTTP 400).',
    });
  });

  it('pages through JSON and SSE and sends native task time with its IANA time zone', async () => {
    const fetchFn = vi.fn(async (url: RequestInfo | URL, request?: RequestInit) => {
      const body = JSON.parse(String(request?.body));
      expect(url).toBe('https://tasksmcp.googleapis.com/mcp/v1self');
      expect(request?.headers).toMatchObject({ 'MCP-Protocol-Version': '2026-07-28' });
      const { name, arguments: args } = body.params;
      const wrap = (structuredContent: unknown) => ({ jsonrpc: '2.0', id: body.id, result: { structuredContent } });
      if (name === 'update_task') {
        expect(args).toEqual({ taskId: timedId, scheduledTime: '20:00:00', timeZone });
        return Response.json(wrap({ id: timedId, scheduledDate: day, scheduledTime: args.scheduledTime }));
      }
      expect(args.filter.state).toBe('ALL');
      return args.pageToken
        ? new Response(`event: message\ndata: ${JSON.stringify(wrap({ tasks: [{ id: 'second' }] }))}\n\n`,
          { headers: { 'Content-Type': 'text/event-stream' } })
        : Response.json(wrap({ tasks: [{ id: timedId }], nextPageToken: 'next' }));
    });
    const api = new GoogleTaskTimesApi({ fetchFn, getToken: () => ({ accessToken: 'test', expiresAt: Date.now() + 900_000,
      obtainedAt: new Date().toISOString() }), getClientConfig: () => null, onAuthLost: () => undefined, saveToken: () => undefined });
    expect((await api.listTimedTasks()).map(task => task.id)).toEqual([timedId, 'second']);
    expect(await api.updateTime(timedId, '20:00', timeZone)).toMatchObject({ id: timedId, scheduledTime: '20:00:00' });
  });
});
