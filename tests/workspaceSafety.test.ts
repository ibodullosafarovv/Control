import { afterEach, describe, expect, it, vi } from 'vitest';
import { controlAppData } from '../services/electron/ipcModels';
import { prepareBackup, restoreQuestion } from '../src/desktop/services/backup';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { deleteTasksFromData } from '../src/desktop/services/googleTaskData';
import { storage } from '../src/desktop/services/storage';
import { undoChange } from '../src/desktop/services/undo';
import type { ControlAppData, Note, ScheduleBlock, TaskItem } from '../src/desktop/types';

const day = '2026-12-29';
const task = (id: string, extra: Partial<TaskItem> = {}): TaskItem =>
  ({ id, title: id, completed: false, order: 0, createdAt: '2026-12-01T00:00:00.000Z', ...extra });
const block = (id: string, extra: Partial<ScheduleBlock> = {}): ScheduleBlock => ({
  id, date: day, startTime: '09:00', endTime: '10:00', kind: 'task', modeId: '', modeName: id, modeIcon: '', modeColor: '#fff',
  workDuration: 60, breakDuration: 0, cycles: 1, status: 'approved', ...extra,
});
const plan = (blocks: ScheduleBlock[]) =>
  ({ [day]: { date: day, blocks, goals: [], timeWindows: [], isApproved: true, updatedAt: '2026-12-01T00:00:00.000Z' } });
const store = (extra: Partial<ControlAppData> = {}): ControlAppData => ({ ...structuredClone(INITIAL_APP_DATA), ...extra });
const link = { accountId: 'acct', listId: 'list', remoteId: 'r1' };
afterEach(() => vi.unstubAllGlobals());

describe('reading a backup', () => {
  it.each([null, 'text', [], {}, { modes: [], settings: {} }, { modes: [{}], settings: {} },
    { ...INITIAL_APP_DATA, tasks: 'x' }, { ...INITIAL_APP_DATA, tasks: [null] }, { ...INITIAL_APP_DATA, plans: { [day]: {} } }])(
    'rejects a file that is not a backup (%#)', raw => {
      expect(prepareBackup(raw, store())).toBeNull();
    });

  it('completes an older backup, passes the app’s own checks and never revives a session', () => {
    const old = { modes: INITIAL_APP_DATA.modes, settings: { userName: 'Old' }, tasks: [task('a')], activeSession: { id: 'running' } };
    const next = prepareBackup(old, store())!;
    expect(next.tasks[0].id).toBe('a');
    expect(next.activeSession).toBeNull();
    expect(next.sessions).toEqual([]);
    expect(controlAppData(JSON.parse(JSON.stringify(next)))).toBe(true);
    expect(old.activeSession).toEqual({ id: 'running' });
  });

  it('keeps this device’s Google connection and does not replay old deletions', () => {
    const current = store({ googleTaskDeletions: [{ localId: 'back', link }, { localId: 'other', link: { ...link, remoteId: 'r2' } }] });
    current.settings.googleCalendar = { ...current.settings.googleCalendar, connected: true };
    const next = prepareBackup(store({
      tasks: [task('back')], googleTaskDeletions: [{ localId: 'ancient', link: { ...link, remoteId: 'r3' } }],
    }), current)!;
    expect(next.settings.googleCalendar.connected).toBe(true);
    expect(next.googleTaskDeletions?.map(entry => entry.localId)).toEqual(['other']);
  });

  it('shows what is there now against what the backup holds', () => {
    const text = restoreQuestion(store({ tasks: [task('a'), task('b')] }), store({ tasks: [task('a')] }),
      { name: 'mine.json', lastModified: new Date(2026, 11, 1).getTime() });
    expect(text).toContain('mine.json');
    expect(text).toContain('tasks: 2 now → 1 in the backup');
    expect(text).toContain('safety copy');
  });
});

describe('restoring in the app', () => {
  it('stops an older, fuller browser copy from replacing the restore at the next launch', async () => {
    const values = new Map([['control_system_app_data_v1', JSON.stringify(store({ tasks: [task('stale')] }))]]);
    const next = store();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    });
    const restoreBackup = vi.fn(() => false);
    vi.stubGlobal('window', { controlAPI: { restoreBackup, getData: async () => next, saveData: async () => true } });
    expect(storage.restoreBackup(next, true)).toBe(false);
    expect(values.has('control_system_app_data_v1')).toBe(true);
    restoreBackup.mockReturnValue(true);
    expect(storage.restoreBackup(next, false)).toBe(true);
    expect(values.has('control_system_app_data_v1')).toBe(true);
    expect(storage.restoreBackup(next, true)).toBe(true);
    expect((await storage.loadData()).tasks).toEqual([]);
    expect(values.get('control_system_before_restore')).toContain('stale');
  });
});

describe('a copy left in the browser storage by an old version', () => {
  const open = async (file: ControlAppData, outcome: string) => {
    const values = new Map([['control_system_app_data_v1', JSON.stringify(store({ tasks: [task('old1'), task('old2')] }))]]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    });
    const saveData = vi.fn(async () => ({ status: 'written' }));
    vi.stubGlobal('window', { controlAPI: { storeHealth: async () => ({ outcome, earlierFile: false }), getData: async () => file, saveData } });
    return { tasks: (await storage.loadData()).tasks.map(item => item.id), saveData, values };
  };

  it('never replaces the saved workspace, even when it holds more', async () => {
    const { tasks, saveData, values } = await open(store({ tasks: [task('mine')] }), 'ok');
    expect(tasks).toEqual(['mine']);
    expect(saveData).not.toHaveBeenCalled();
    expect(values.has('control_system_app_data_v1')).toBe(false);
    expect(values.get('control_system_before_restore')).toContain('old1');
  });

  it('is still brought in when there is no saved workspace yet, once', async () => {
    const { tasks, saveData, values } = await open(store(), 'fresh');
    expect(tasks).toEqual(['old1', 'old2']);
    expect(saveData).toHaveBeenCalledOnce();
    expect(values.has('control_system_app_data_v1')).toBe(false);
  });
});

describe('undoing a deletion', () => {
  it('returns a task and its Planner blocks without losing later edits', () => {
    const before = store({
      tasks: [task('a'), task('b'), task('c')], plans: plan([block('b1', { taskId: 'b' }), block('mine', { kind: 'event' })]),
    });
    const after = deleteTasksFromData(before, item => item.id === 'b');
    expect(after.plans[day].blocks).toHaveLength(1);
    const later = { ...after, tasks: after.tasks.map(item => item.id === 'a' ? { ...item, title: 'edited' } : item) };
    const { data, renames } = undoChange(later, before, after);
    expect(renames.size).toBe(0);
    expect(data.tasks.map(item => item.title)).toEqual(['edited', 'b', 'c']);
    expect(data.plans[day].blocks.map(item => item.id).sort()).toEqual(['b1', 'mine']);
    expect(undoChange(data, before, after).data).toBe(data);
  });

  it('gives a Google task a new identity so its queued deletion cannot remove it', () => {
    const session = { id: 's', taskIds: ['g'], taskMinutes: { g: 5 }, startTime: '2026-12-01T10:00:00.000Z' };
    const before = store({
      tasks: [task('g', { googleTask: link }), task('child', { parentTaskId: 'g' })],
      plans: plan([block('b1', { taskId: 'g', googleCalendarEventId: 'e1' })]), sessions: [session as never],
    });
    const after = deleteTasksFromData(before, item => item.id === 'g', { calendarAccountId: 'acct' });
    expect(after.googleTaskCalendarDeletions).toHaveLength(1);
    const { data, renames } = undoChange(after, before, after);
    const taskId = renames.get('g')!;
    expect(taskId).not.toBe('g');
    const restored = data.tasks.find(item => item.id === taskId)!;
    expect(restored.googleTask).toEqual({ accountId: 'acct', listId: 'list' });
    expect(data.googleTaskDeletions).toEqual(after.googleTaskDeletions);
    expect(data.tasks.find(item => item.id === 'child')?.parentTaskId).toBe(taskId);
    const [copy] = data.plans[day].blocks;
    expect(copy).toMatchObject({ taskId });
    expect(copy.id).not.toBe('b1');
    expect(copy.googleCalendarEventId).toBeUndefined();
    expect(data.sessions[0]).toMatchObject({ taskIds: [taskId], taskMinutes: { [taskId]: 5 } });
  });

  it('puts a note back where it was, once', () => {
    const notes = ['1', '2', '3'].map(id => ({ id, content: id, createdAt: day, updatedAt: day }) as Note);
    const before = store({ notes });
    const data = store({ notes: [notes[0], notes[2]] });
    const undone = undoChange(data, before, data).data;
    expect(undone.notes?.map(note => note.id)).toEqual(['1', '2', '3']);
    expect(undoChange(undone, before, data).data).toBe(undone);
  });
});
