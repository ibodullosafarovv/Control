import { describe, expect, it } from 'vitest';
import { decodeStore } from '../services/electron/decodeStore';
import { isSpazioRequest } from '../services/electron/spazioBridge';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { mutateSpazioTasks, spazioRevision, spazioTaskList } from '../src/desktop/services/spazioTasks';
import type { SpazioRequest } from '../src/desktop/types/spazio';

const projectId = '06318274-545a-4c94-9d61-41143d0e35fd';
const secondProject = '603097be-6dc1-4f93-b035-9aae024aa356';
const taskId = 'task-spazio-387b8da2-5892-47af-b6d0-0bdf8feadd44';
const localTask = {
  id: 'task-local',
  title: 'Review notes',
  completed: false,
  order: 0,
  createdAt: '2026-10-15T00:00:00.000Z',
};

const request = (action: SpazioRequest['action'], args?: Partial<SpazioRequest>): SpazioRequest =>
  ({ version: 1, action, projectId, ...args });

describe('Spazio project tasks', () => {
  it('keeps stable mappings by ID across duplicate titles, retries and store decoding', () => {
    const create = request('create', { taskId, title: localTask.title });
    expect(isSpazioRequest(create)).toBe(true);
    const { tasks } = mutateSpazioTasks({ ...INITIAL_APP_DATA, tasks: [localTask] }, create);
    const persisted = decodeStore(JSON.parse(JSON.stringify({ ...INITIAL_APP_DATA, tasks })))!;
    expect(spazioTaskList(persisted, request('list')).tasks?.map(task => task.id)).toEqual([taskId]);
    expect(mutateSpazioTasks(persisted, create)).toEqual({ reply: { version: 1, ok: true } });
    expect(mutateSpazioTasks(persisted, { ...create, projectId: secondProject }).reply.ok).toBe(false);
  });

  it('rejects stale changes and foreign project edits while allowing a confirmed completion and unlink', () => {
    const original = { ...localTask, spazioProjectId: projectId };
    const updated = { ...original, title: 'An edit already made in Control' };
    const snapshot = { ...INITIAL_APP_DATA, tasks: [updated] };
    const args = { taskId: updated.id, revision: spazioRevision(original) };
    expect(mutateSpazioTasks(snapshot, request('delete', args)).tasks).toBeUndefined();
    args.revision = spazioRevision(updated);
    expect(mutateSpazioTasks(snapshot, request('delete', { ...args, projectId: secondProject })).tasks).toBeUndefined();
    const completed = mutateSpazioTasks(snapshot, request('complete', { ...args, completed: true })).tasks![0];
    expect(completed).toMatchObject({ completed: true, title: updated.title, spazioProjectId: projectId });
    expect(completed.completedAt).toBeDefined();
    const unlinked = mutateSpazioTasks({ ...snapshot, tasks: [completed] }, request('unlink', {
      taskId: updated.id, revision: spazioRevision(completed),
    })).tasks![0];
    expect(unlinked.spazioProjectId).toBeUndefined();
    expect(unlinked.completed).toBe(true);
  });

  it('requires IDs and revisions and accepts false completion explicitly', () => {
    expect(isSpazioRequest(request('complete', { taskId, revision: projectId, completed: false }))).toBe(true);
    expect(isSpazioRequest(request('delete', { taskId }))).toBe(false);
    expect(isSpazioRequest(request('focus', { taskId, modeId: 'mode-deep-work' }))).toBe(false);
    expect(isSpazioRequest(request('create', { taskId: 'task-1', title: 'Duplicate' }))).toBe(false);
    expect(isSpazioRequest(request('list', { title: 'Unexpected' }))).toBe(false);
  });
});
