import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleApiError } from '../services/electron/google/api';
import { GOOGLE_TASKS_SCOPE, type AuthTokens } from '../services/electron/google/credentials';
import { TaskSyncEngine } from '../services/electron/google/taskSync';
import { GoogleTasksApi, type GoogleTaskResource } from '../services/electron/google/tasksApi';
import { controlAppData, googleApplyMutations } from '../services/electron/ipcModels';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { applyGoogleTaskChanges, defaultGoogleTaskDestination, deleteTasksFromData, saveTaskWithPlannerLink } from '../src/desktop/services/googleTaskData';
import type { ControlAppData, GoogleTaskFields, ScheduleBlock, TaskItem } from '../src/desktop/types';

const account = '1234';
const listId = 'list-a';
const day = '2026-11-27';
const time = '22:45';
const profile = { accountId: account, listId };

function localTask(overrides: Partial<TaskItem> = {}): TaskItem {
  return { id: 'local', title: 'Native task', description: 'Local notes', scheduledDate: day, scheduledTime: time,
    completed: false, order: 1, createdAt: '2026-11-20T00:00:00Z', googleTask: profile, ...overrides };
}

function harness(initial: TaskItem[] = []) {
  let data: ControlAppData = { ...structuredClone(INITIAL_APP_DATA), tasks: initial };
  let serial = 0;
  const remote = new Map<string, GoogleTaskResource>();
  const write = (id: string, fields: Partial<GoogleTaskFields>, current?: GoogleTaskResource): GoogleTaskResource => {
    const next = {
      ...current, id, etag: `etag-${++serial}`,
      title: fields.title ?? current?.title,
      notes: fields.description ?? current?.notes,
      due: fields.scheduledDate === null ? undefined : fields.scheduledDate ? `${fields.scheduledDate}T00:00:00Z` : current?.due,
      status: fields.completed === undefined ? current?.status : fields.completed ? 'completed' as const : 'needsAction' as const,
      completed: fields.completed === undefined ? current?.completed : fields.completed ? '2026-11-27T13:00:00Z' : undefined,
    };
    remote.set(id, next);
    return { ...next };
  };
  const get = (id: string, etag?: string) => {
    const item = remote.get(id);
    if (!item || item.deleted) throw new GoogleApiError('Missing task', 404, 'not_found');
    if (etag && item.etag !== etag) throw new GoogleApiError('Conflict', 412, 'conflict');
    return item;
  };
  const api = {
    listTasks: vi.fn(async (_list: string) => [...remote.values()].map(row => ({ ...row }))),
    insertTask: vi.fn(async (_list: string, fields: GoogleTaskFields) => {
      const task = write(`generated-${serial}`, fields);
      task.parent = fields.parentId ?? undefined;
      remote.set(task.id, task);
      return task;
    }),
    patchTask: vi.fn(async (_list: string, id: string, fields: Partial<GoogleTaskFields>, etag?: string) =>
      write(id, fields, get(id, etag))),
    moveTask: vi.fn(async (_list: string, id: string, parentId: string | null, etag?: string) =>
      write(id, {}, { ...get(id, etag), parent: parentId ?? undefined })),
    getTask: vi.fn(async (_list: string, id: string) => get(id)),
    deleteTask: vi.fn(async (_list: string, id: string, etag?: string) => {
      get(id, etag);
      remote.set(id, { id, deleted: true });
    }),
  };

  const apply = vi.fn(async (mutations) => {
    expect(googleApplyMutations(mutations)).toBe(true);
    const result = applyGoogleTaskChanges(data, mutations);
    if (!result) return { success: false };
    expect(controlAppData(result)).toBe(true);
    data = result;
    return { success: true };
  });
  let engine = new TaskSyncEngine({ api, getData: () => data, apply });
  return {
    api, apply, remote,
    sync: () => engine.syncLists(account, [listId]),
    syncLists: (selected: string[]) => engine.syncLists(account, selected),
    syncOtherAccount: () => engine.syncLists('5678', [listId]),
    get data() { return data; },
    edit: (fields: Partial<TaskItem>, id = data.tasks[0].id) => {
      data = { ...data, tasks: data.tasks.map(task => task.id === id ? { ...task, ...fields } : task) };
    },
    remove: (id = data.tasks[0].id) => { data = deleteTasksFromData(data, task => task.id === id); },
    unconfirmed: () => engine.unconfirmed(account),
    approveResend: (id = 'local') => engine.approveResend(id),
    restart: () => {
      data = JSON.parse(JSON.stringify(data));
      engine = new TaskSyncEngine({ api, getData: () => data, apply });
    },
  };
}

describe('native Google Tasks reconciliation', () => {
  it('uses the first eligible Google list when the task composer has no destination picker', () => {
    const lists = [{ id: 'unselected', title: 'Unselected' }, { id: listId, title: 'List A' }, { id: 'list-b', title: 'List B' }];
    const status = { accountId: account, enabled: true, authorized: true, lists, selectedListIds: [listId, 'list-b'] };
    expect(defaultGoogleTaskDestination(status)).toEqual(profile);
    expect(defaultGoogleTaskDestination({ ...status, selectedListIds: ['missing'] })).toBeUndefined();
    expect(defaultGoogleTaskDestination({ ...status, enabled: false })).toBeUndefined();
    expect(defaultGoogleTaskDestination({ ...status, authorized: false })).toBeUndefined();
  });

  it.each([
    { allDay: false, expectedTime: time },
    { allDay: true, expectedTime: undefined },
  ])('links a Planner entry to the same native task (allDay=$allDay)', ({ allDay, expectedTime }) => {
    const task = localTask({ scheduledDate: undefined, scheduledTime: undefined, source: 'calendar', sourceId: 'planner' });
    const block: ScheduleBlock = {
      id: 'planner', date: day, kind: 'task', allDay, startTime: allDay ? '00:00' : time,
      endTime: allDay ? '23:59' : '23:00', modeId: '', modeName: task.title,
      modeIcon: '', modeColor: '', workDuration: 15, breakDuration: 0, cycles: 1, status: 'approved',
    };
    const data = { ...structuredClone(INITIAL_APP_DATA), tasks: [task], plans: {
      [day]: { date: day, blocks: [block], goals: [], timeWindows: [], isApproved: true, updatedAt: '' },
    } };
    const next = saveTaskWithPlannerLink(data, task);
    expect(controlAppData(next)).toBe(true);
    expect(next.tasks).toEqual([{ ...task, source: 'manual', sourceId: undefined, scheduledDate: day, scheduledTime: expectedTime }]);
    expect(next.plans[day].blocks).toEqual([{ ...block, taskId: task.id }]);
  });

  it('uploads a native task, then edits title, notes and date, completes, reopens and deletes it', async () => {
    const h = harness([localTask()]);
    await h.sync();
    await h.sync(); // Removes the recovery marker after the ID is saved.
    const id = h.data.tasks[0].googleTask!.remoteId!;
    expect(h.remote.get(id)).toMatchObject({ title: 'Native task', notes: 'Local notes', due: `${day}T00:00:00Z` });
    h.edit({ title: 'Edited', description: 'New notes', scheduledDate: '2026-12-03', completed: true, controlMinutes: 23 });
    await h.sync();
    expect(h.remote.get(id)).toMatchObject({ title: 'Edited', notes: 'New notes', due: '2026-12-03T00:00:00Z', status: 'completed' });
    expect(h.data.tasks[0]).toMatchObject({ scheduledTime: time, completed: true, controlMinutes: 23 });
    h.edit({ completed: false, completedAt: undefined, scheduledDate: undefined, description: undefined });
    await h.sync();
    expect(h.remote.get(id)).toMatchObject({ status: 'needsAction', due: undefined, notes: '' });
    expect(h.data.tasks[0]).toMatchObject({ scheduledTime: time, completed: false });
    h.remove();
    h.restart();
    await h.sync();
    expect(h.remote.get(id)?.deleted).toBe(true);
    expect(h.data.googleTaskDeletions).toEqual([]);
    expect(h.data.tasks).toEqual([]);
    expect(h.api.insertTask).toHaveBeenCalledTimes(1);
  });

  it('does not upload a task removed after claiming its create but before sending the request', async () => {
    const h = harness([localTask()]);
    const apply = h.apply.getMockImplementation()!;
    h.apply.mockImplementationOnce(async mutations => {
      const response = await apply(mutations);
      h.remove();
      return response;
    });
    await h.sync();
    expect(h.api.insertTask).not.toHaveBeenCalled();
    expect(h.data.tasks).toEqual([]);
    expect(h.data.googleTaskDeletions).toEqual([]);
  });

  it('deletes a task moved to another selected list without reimporting it', async () => {
    const h = harness([localTask({ googleTask: { ...profile, remoteId: 'moving' } })]);
    h.remove();
    h.remote.set('moving', { id: 'moving', title: 'Moved then deleted', etag: 'v1' });
    h.api.listTasks.mockImplementation(async list => list === listId
      ? [{ id: 'moving', deleted: true }] : [...h.remote.values()]);
    await h.syncLists([listId, 'list-b']);
    expect(h.api.deleteTask).toHaveBeenCalledWith('list-b', 'moving', 'v1');
    expect(h.data.tasks).toEqual([]);
    expect(h.data.googleTaskDeletions).toEqual([]);
  });

  it('confirms a queued deletion directly when Google omits its tombstone from the list', async () => {
    const h = harness();
    h.remote.set('vanished', { id: 'vanished', title: 'Before deletion' });
    await h.sync();
    h.remove();
    h.remote.clear();
    h.restart();
    await h.sync();
    expect(h.api.getTask).toHaveBeenCalledWith(listId, 'vanished');
    expect(h.api.deleteTask).not.toHaveBeenCalled();
    expect(h.data.googleTaskDeletions).toEqual([]);
  });

  it('removes only the Planner blocks tied to the explicitly deleted task and queues Calendar copies', () => {
    const task = localTask({ source: 'calendar', sourceId: 'mirror', googleTask: { ...profile, remoteId: 'native' } });
    const block = (id: string, overrides: Partial<ScheduleBlock>): ScheduleBlock => ({
      id, date: day, kind: 'task', startTime: '09:00', endTime: '10:00', modeId: '',
      modeName: 'Test', modeIcon: '', modeColor: '', workDuration: 60, breakDuration: 0, cycles: 1, status: 'approved', ...overrides,
    });
    const blocks = [
      block('mirror', { googleCalendarEventId: 'calendar-copy' }),
      block('cycle', { taskId: task.id }),
      block('similar-title', {}),
      block('actual-event', { kind: 'event', taskId: task.id }),
    ];
    const data = { ...structuredClone(INITIAL_APP_DATA), tasks: [task], plans: {
      [day]: { date: day, blocks, goals: [], timeWindows: [], isApproved: false, updatedAt: '' },
    } };
    const next = deleteTasksFromData(data, () => true, { calendarAccountId: account });
    expect(controlAppData(next)).toBe(true);
    expect(next.plans[day].blocks.map(item => item.id)).toEqual(['similar-title', 'actual-event']);
    expect(next.googleTaskCalendarDeletions).toEqual([
      { accountId: account, blockId: 'mirror', eventId: 'calendar-copy', calendarId: undefined },
      { accountId: account, blockId: 'cycle', eventId: undefined, calendarId: undefined },
    ]);
    expect(next.googleTaskDeletions).toEqual([{ localId: task.id, link: task.googleTask }]);
    expect(deleteTasksFromData(data, () => true, { keepPlannerBlocks: true }).plans).toBe(data.plans);
  });

  it('imports and updates a native task without calendar blocks, then completes, reopens and deletes it', async () => {
    const h = harness();
    h.remote.set('r', { id: 'r', title: 'Google task', due: '2026-11-27T00:00:00Z', notes: 'Google notes' });
    await h.sync();
    const [task] = h.data.tasks;
    expect(task).toMatchObject({ scheduledDate: day, completed: false, description: 'Google notes' });
    expect(task.scheduledTime).toBeUndefined();
    expect(h.data.plans).toEqual(INITIAL_APP_DATA.plans);
    const legacyTiming = { id: 'legacy-timed-task', date: day, time };
    h.edit({ scheduledTime: time, controlMinutes: 42, googleTask: { ...task.googleTask!, timing: legacyTiming } });
    h.remote.set('r', { id: 'r', title: 'Remote edit', notes: 'Updated Google notes', due: '2026-11-28T00:00:00Z',
      status: 'completed', completed: '2026-11-27T13:00:00Z' });
    await h.sync();
    expect(h.data.tasks[0]).toMatchObject({ id: task.id, title: 'Remote edit', description: 'Updated Google notes',
      completed: true, scheduledDate: '2026-11-28', scheduledTime: time, controlMinutes: 42,
      googleTask: { timing: legacyTiming } });
    h.remote.set('r', { id: 'r', title: 'Remote edit', status: 'needsAction' });
    await h.sync();
    expect(h.data.tasks[0]).toMatchObject({ id: task.id, completed: false, scheduledDate: undefined, scheduledTime: time });
    h.remote.set('r', { id: 'r', deleted: true });
    h.edit({ title: 'Concurrent local edit' });
    await h.sync();
    expect(h.data.tasks).toEqual([]);
    expect(h.api.patchTask).not.toHaveBeenCalled();
  });

  it('recovers an accepted insert after a lost response and restart, with a durable ID before marker cleanup', async () => {
    const h = harness([localTask()]);
    h.api.insertTask.mockImplementationOnce(async (_list, fields) => {
      h.remote.set('recovered', { id: 'recovered', notes: fields.description, title: fields.title, due: `${day}T00:00:00Z` });
      throw new GoogleApiError('Network failure', 0, 'transient');
    });
    await expect(h.sync()).rejects.toMatchObject({ kind: 'transient' });
    expect(h.data.tasks[0].googleTask).toMatchObject({ createAttempted: true });
    h.restart();
    await h.sync();
    expect(h.data.tasks[0].googleTask?.remoteId).toBe('recovered');
    expect(h.api.patchTask).not.toHaveBeenCalled();
    h.restart();
    await h.sync();
    await h.sync();
    expect(h.api.insertTask).toHaveBeenCalledTimes(1);
    expect(h.api.patchTask).toHaveBeenCalledTimes(1);
    expect(h.remote.get('recovered')?.notes).toBe('Local notes');
    expect(h.data.tasks).toHaveLength(1);
  });

  it('never replays an unresolved insert and preserves edits made offline before the first request', async () => {
    const h = harness([localTask()]);
    h.api.listTasks.mockRejectedValueOnce(new GoogleApiError('Unavailable', 0, 'transient'));
    await expect(h.sync()).rejects.toMatchObject({ kind: 'transient' });
    expect(h.api.insertTask).not.toHaveBeenCalled();
    h.edit({ title: 'Edited offline' });
    h.restart();
    h.api.insertTask.mockRejectedValueOnce(new GoogleApiError('Unavailable', 0, 'transient'));
    await expect(h.sync()).rejects.toMatchObject({ kind: 'transient' });
    expect(h.api.insertTask.mock.calls[0][1].title).toBe('Edited offline');
    h.restart();
    expect(await h.sync()).toContain('without uploading a duplicate');
    expect(h.api.insertTask).toHaveBeenCalledTimes(1);
    expect(h.data.tasks[0].title).toBe('Edited offline');
  });

  describe('send again', () => {
    afterEach(() => { vi.useRealTimers(); });
    const cutOff = async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const h = harness([localTask()]);
      let arrive = () => {};
      h.api.insertTask.mockImplementationOnce(async (_list, fields) => {
        arrive = () => h.remote.set('late', { id: 'late', etag: 'late', notes: fields.description, title: fields.title, due: `${day}T00:00:00Z` });
        throw new GoogleApiError('Network failure', 0, 'transient');
      });
      await expect(h.sync()).rejects.toMatchObject({ kind: 'transient' });
      return { h, arrive: () => arrive() };
    };
    const checkRepeatedly = async (h: ReturnType<typeof harness>) => {
      for (let i = 0; i < 3; i++) { await h.sync(); vi.setSystemTime(Date.now() + 5 * 60_000); }
    };

    it('offers the task only after repeated checks, then sends it once', async () => {
      const { h } = await cutOff();
      await h.sync();
      expect(h.unconfirmed()).toEqual([]);
      await checkRepeatedly(h);
      expect(h.unconfirmed()).toEqual([{ id: 'local', title: 'Native task' }]);
      expect(h.api.insertTask).toHaveBeenCalledTimes(1);
      h.approveResend();
      expect(await h.sync()).toBeUndefined();
      expect(h.api.insertTask).toHaveBeenCalledTimes(2);
      expect(h.data.tasks[0].googleTask?.remoteId).toBeDefined();
      expect(h.unconfirmed()).toEqual([]);
      await h.sync();
      expect(h.remote.size).toBe(1);
      expect([...h.remote.values()][0].notes).toBe('Local notes');
    });

    it('links the first copy instead of sending another when it turns up after all', async () => {
      const { h, arrive } = await cutOff();
      await checkRepeatedly(h);
      arrive();
      h.approveResend();
      await h.sync();
      expect(h.api.insertTask).toHaveBeenCalledTimes(1);
      expect(h.data.tasks).toHaveLength(1);
      expect(h.data.tasks[0].googleTask?.remoteId).toBe('late');
    });

    it('waits again when the second attempt is cut off too', async () => {
      const { h } = await cutOff();
      await checkRepeatedly(h);
      h.api.insertTask.mockRejectedValueOnce(new GoogleApiError('Network failure', 0, 'transient'));
      h.approveResend();
      await expect(h.sync()).rejects.toMatchObject({ kind: 'transient' });
      expect(h.unconfirmed()).toEqual([]);
      await h.sync();
      expect(h.api.insertTask).toHaveBeenCalledTimes(2);
      await checkRepeatedly(h);
      expect(h.unconfirmed()).toHaveLength(1);
    });
  });

  it('retries a definitively rejected, rate-limited insert', async () => {
    const h = harness([localTask()]);
    h.api.insertTask.mockRejectedValueOnce(new GoogleApiError('Rate limit', 429, 'rate_limit', 1000));
    await expect(h.sync()).rejects.toMatchObject({ kind: 'rate_limit' });
    expect(h.data.tasks[0].googleTask?.createAttempted).toBeUndefined();
    h.restart();
    await h.sync();
    expect(h.data.tasks[0].googleTask?.remoteId).toBeDefined();
    expect(h.remote.size).toBe(1);
  });

  it('merges concurrent fields, uses Control for same-field conflicts and retries an ETag race', async () => {
    const h = harness();
    h.remote.set('r', { id: 'r', etag: 'v1', title: 'Base', notes: 'Base notes' });
    await h.sync();
    h.edit({ title: 'Local title' });
    h.remote.set('r', { id: 'r', etag: 'v2', title: 'Remote title', notes: 'Remote notes' });
    h.api.patchTask.mockRejectedValueOnce(new GoogleApiError('Conflict', 412, 'conflict'));
    expect(await h.sync()).toContain('Conflict');
    expect(h.data.tasks[0].googleTask?.baseline?.title).toBe('Base');
    h.restart();
    await h.sync();
    await h.sync();
    expect(h.remote.get('r')).toMatchObject({ title: 'Local title', notes: 'Remote notes' });
    expect(h.data.tasks[0]).toMatchObject({ title: 'Local title', description: 'Remote notes' });
    expect(h.api.patchTask).toHaveBeenCalledTimes(2);
  });

  it('retains the latest Control edit if it races a pull between listing and commit', async () => {
    const h = harness();
    h.remote.set('r', { id: 'r', title: 'Base' });
    await h.sync();
    h.remote.set('r', { id: 'r', title: 'Remote edit', notes: 'Notes' });
    const realApply = h.apply.getMockImplementation()!;
    h.apply.mockImplementationOnce(async (mutations) => {
      h.edit({ title: 'Late edit' });
      return realApply(mutations);
    });
    await h.sync();
    expect(h.data.tasks[0]).toMatchObject({ title: 'Late edit', description: 'Notes' });
    await h.sync();
    expect(h.remote.get('r')).toMatchObject({ title: 'Late edit', notes: 'Notes' });
  });

  it('keeps a local reversal that happens while a previous write is reaching Google', async () => {
    const h = harness();
    h.remote.set('r', { id: 'r', title: 'Original' });
    await h.sync();
    h.edit({ title: 'First edit' });
    const patch = h.api.patchTask.getMockImplementation()!;
    h.api.patchTask.mockImplementationOnce(async (...args) => {
      h.edit({ title: 'Original' });
      return patch(...args);
    });
    await h.sync();
    expect(h.data.tasks[0].title).toBe('Original');
    expect(h.remote.get('r')?.title).toBe('First edit');
    await h.sync();
    expect(h.remote.get('r')?.title).toBe('Original');
  });

  it('imports subtasks, syncs reparenting, and protects existing children from parent deletion', async () => {
    const h = harness();
    h.remote.set('p', { id: 'p', title: 'Parent' });
    h.remote.set('c', { id: 'c', title: 'Child', parent: 'p' });
    await h.sync();
    const [parent, child] = h.data.tasks;
    expect(child.parentTaskId).toBe(parent.id);
    h.remove(parent.id);
    expect(await h.sync()).toContain('has subtasks');
    expect(h.api.deleteTask).not.toHaveBeenCalled();
    h.edit({ parentTaskId: undefined }, child.id);
    await h.sync();
    expect(h.api.moveTask).toHaveBeenCalledWith(listId, 'c', null, undefined);
    await h.sync();
    expect(h.remote.get('p')?.deleted).toBe(true);
    expect(h.remote.get('c')?.deleted).toBeUndefined();
  });

  it('creates a child under its synced parent', async () => {
    const h = harness([localTask({ id: 'parent' }), localTask({ id: 'child', parentTaskId: 'parent' })]);
    await h.sync();
    const [parent, child] = h.data.tasks;
    expect(h.remote.get(child.googleTask!.remoteId!)?.parent).toBe(parent.googleTask?.remoteId);
  });

  it('retains the native task ID, local time and progress when Google moves it to another selected list', async () => {
    const h = harness();
    h.remote.set('moved', { id: 'moved', title: 'Before move', notes: 'Notes' });
    await h.sync();
    const id = h.data.tasks[0].id;
    h.edit({ scheduledTime: time, controlMinutes: 31 });
    h.api.listTasks.mockImplementation(async (list) => list === listId
      ? [{ id: 'moved', deleted: true }]
      : [{ id: 'moved', title: 'After move', notes: 'Notes' }]);
    await h.syncLists([listId, 'list-b']);
    expect(h.data.tasks).toHaveLength(1);
    expect(h.data.tasks[0]).toMatchObject({ id, title: 'After move', scheduledTime: time, controlMinutes: 31,
      googleTask: { listId: 'list-b', remoteId: 'moved' } });
  });

  it('isolates identical remote IDs across accounts and ignores missing rows and restored local absences', async () => {
    const h = harness();
    h.remote.set('same-id', { id: 'same-id', title: 'First account' });
    await h.sync();
    const [old] = h.data.tasks;
    h.remote.set('same-id', { id: 'same-id', title: 'Second account' });
    await h.syncOtherAccount();
    expect(h.data.tasks.map(task => task.title)).toEqual(['First account', 'Second account']);
    expect(h.data.tasks[1].id).not.toBe(old.id);
    h.remote.clear();
    expect(await h.sync()).toContain('kept the local copy');
    expect(h.data.tasks).toHaveLength(2);
    const restored = harness();
    restored.remote.set('same-id', { id: 'same-id', title: 'Still here' });
    await restored.sync();
    expect(restored.api.deleteTask).not.toHaveBeenCalled();
    expect(restored.data.tasks).toHaveLength(1);
  });
});

function client(fetchFn: typeof fetch, extra: { tokens?: AuthTokens; onAuthLost?: () => void; sleep?: (ms: number) => Promise<void> } = {}) {
  let tokens: AuthTokens = extra.tokens ?? {
    accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 120_000, obtainedAt: new Date().toISOString(),
    accountId: account, scope: GOOGLE_TASKS_SCOPE,
  };
  return new GoogleTasksApi({
    fetchFn, getToken: () => tokens, saveToken: next => { tokens = next; },
    getClientConfig: () => ({ clientId: 'test.apps.googleusercontent.com' }),
    onAuthLost: extra.onAuthLost ?? (() => undefined),
    sleep: extra.sleep ?? (async () => undefined),
  });
}

describe('Google Tasks HTTP requests', () => {
  it('paginates both endpoints including completed, hidden and deleted tasks', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const second = url.searchParams.has('pageToken');
      return Response.json({ items: [{ id: second ? 'second' : 'first', title: 'Title' }], nextPageToken: second ? undefined : 'next' });
    });
    const api = client(fetch);
    expect(await api.listTaskLists()).toHaveLength(2);
    expect(await api.listTasks(listId)).toHaveLength(2);
    for (const [url] of fetch.mock.calls.slice(2)) {
      const query = new URL(String(url)).searchParams;
      expect([...['showCompleted', 'showHidden', 'showDeleted'].map(key => query.get(key))]).toEqual(['true', 'true', 'true']);
      expect(query.get('showAssigned')).toBe('false');
    }
  });

  it('uses date-only UTC encoding, supports clearing it, and leaves time out of the request', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ id: 'r' }));
    const api = client(fetch);
    await api.patchTask(listId, 'r', { scheduledDate: day }, '"v1"');
    await api.patchTask(listId, 'r', { scheduledDate: null, completed: false });
    expect(JSON.parse(String(fetch.mock.calls[0][1]!.body))).toEqual({ due: `${day}T00:00:00.000Z` });
    expect(new Headers(fetch.mock.calls[0][1]!.headers).get('if-match')).toBe('"v1"');
    expect(JSON.parse(String(fetch.mock.calls[1][1]!.body))).toEqual({ due: null, status: 'needsAction', completed: null });
  });

  it('honors Retry-After for safe reads and does not replay an ambiguous insert', async () => {
    const fetch = vi.fn(async () => Response.json({ items: [] }))
      .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'Retry-After': '2' } }));
    const sleep = vi.fn(async (_ms: number) => undefined);
    const api = client(fetch, { sleep });
    await api.listTasks(listId);
    expect(sleep).toHaveBeenCalledWith(2000);
    fetch.mockRejectedValueOnce(new TypeError('offline'));
    await expect(api.insertTask(listId, { title: 'Task', description: '', completed: false, scheduledDate: null, parentId: null }))
      .rejects.toMatchObject({ kind: 'transient' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('refreshes expired credentials before querying Tasks and keeps the Calendar transport usable', async () => {
    const lost = vi.fn();
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fresh', expires_in: 3600 });
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fresh');
      if (url.hostname === 'tasks.googleapis.com') return Response.json({ error: { errors: [{ reason: 'forbidden' }] } }, { status: 403 });
      return Response.json({ items: [{ id: 'cal', summary: 'Calendar' }] });
    });
    const api = client(fetch, { tokens: { accessToken: 'expired', refreshToken: 'refresh', expiresAt: 0, obtainedAt: '', accountId: account, scope: GOOGLE_TASKS_SCOPE }, onAuthLost: lost });
    await expect(api.listTaskLists()).rejects.toMatchObject({ status: 403 });
    expect(await api.listCalendars()).toHaveLength(1);
    expect(lost).not.toHaveBeenCalled();
  });
});
