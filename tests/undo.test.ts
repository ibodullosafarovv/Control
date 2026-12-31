import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { deleteTasksFromData } from '../src/desktop/services/googleTaskData';
import { changedItem, snapshot, undoChange } from '../src/desktop/services/undo';
import { placeCard } from '../src/desktop/components/placeCard';
import type { ControlAppData, ScheduleBlock, TaskItem } from '../src/desktop/types';

const [day, tomorrow] = ['2026-12-29', '2026-12-30'];
const task = (id: string, extra: Partial<TaskItem> = {}): TaskItem =>
  ({ id, title: id, completed: false, order: 0, createdAt: '2026-12-01T00:00:00.000Z', ...extra });
const block = (id: string, extra: Partial<ScheduleBlock> = {}): ScheduleBlock => ({
  id, date: day, startTime: '09:00', endTime: '10:00', kind: 'event', modeId: '', modeName: id, modeIcon: '', modeColor: '#fff',
  workDuration: 60, breakDuration: 0, cycles: 1, status: 'approved', ...extra,
});
const plan = (date: string, blocks: ScheduleBlock[]) => ({ date, blocks, goals: [], timeWindows: [], isApproved: true, updatedAt: '2026-12-01T00:00:00.000Z' });
const store = (extra: Partial<ControlAppData> = {}): ControlAppData => ({ ...structuredClone(INITIAL_APP_DATA), tasks: [], plans: {}, ...extra });
const undo = (data: ControlAppData, before: ControlAppData, after: ControlAppData) => undoChange(data, snapshot(before), snapshot(after)).data;
const ids = (items: { id: string }[]) => items.map(item => item.id);
afterEach(() => vi.useRealTimers());

describe('taking one change back', () => {
  it('puts back an edit but keeps what changed since', () => {
    const before = store({ tasks: [task('a', { priority: 'low' })] });
    const after = { ...before, tasks: [{ ...before.tasks[0], title: 'renamed', priority: 'high' as const }] };
    const later = { ...after, tasks: [{ ...after.tasks[0], priority: 'medium' as const, controlMinutes: 25 }, task('synced')] };
    const next = undo(later, before, after);
    expect(next.tasks[0]).toMatchObject({ title: 'a', priority: 'medium', controlMinutes: 25 });
    expect(ids(next.tasks)).toEqual(['a', 'synced']);
  });

  it('returns the same data when there is nothing left to take back', () => {
    const before = store({ tasks: [task('a')] });
    const after = { ...before, tasks: [{ ...before.tasks[0], title: 'b' }] };
    const gone = { ...after, tasks: [] };
    expect(undo(gone, before, after)).toBe(gone);
  });

  it('takes an added task away again, and redo brings it back', () => {
    const before = store({ tasks: [task('a')] });
    const after = { ...before, tasks: [...before.tasks, task('b')] };
    const undone = undo(after, before, after);
    expect(ids(undone.tasks)).toEqual(['a']);
    expect(ids(undo(undone, after, undone).tasks)).toEqual(['a', 'b']);
  });

  it('moves a block back to its day and time', () => {
    const before = store({ plans: { [day]: plan(day, [block('x')]), [tomorrow]: plan(tomorrow, []) } });
    const moved = block('x', { date: tomorrow, startTime: '12:00', endTime: '13:00' });
    const after = { ...before, plans: { [day]: plan(day, []), [tomorrow]: plan(tomorrow, [moved]) } };
    const next = undo(after, before, after);
    expect(next.plans[day].blocks).toMatchObject([{ id: 'x', date: day, startTime: '09:00', endTime: '10:00' }]);
    expect(next.plans[tomorrow].blocks).toEqual([]);
  });

  it('restores an order only while nobody has reordered since', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(id => task(id));
    const before = store({ tasks: [a, b, c] });
    const after = { ...before, tasks: [c, a, b] };
    expect(ids(undo({ ...after, tasks: [c, task('new'), a, b] }, before, after).tasks)).toEqual(['a', 'new', 'b', 'c']);
    expect(ids(undo({ ...after, tasks: [b, c, a] }, before, after).tasks)).toEqual(['b', 'c', 'a']);
  });

  it('brings a Google task back as a new one, with its block and subtask still attached', () => {
    const googleTask = { accountId: 'acct', listId: 'list', remoteId: 'r1' };
    const before = store({
      tasks: [task('a', { googleTask }), task('child', { parentTaskId: 'a' })],
      plans: { [day]: plan(day, [block('x', { kind: 'task', taskId: 'a' })]) },
    });
    const after = deleteTasksFromData(before, item => item.id === 'a', { calendarAccountId: 'acct' });
    expect(after.googleTaskDeletions).toHaveLength(1);
    const { data, renames } = undoChange(after, snapshot(before), snapshot(after), { calendarAccountId: 'acct' });
    const id = renames.get('a')!;
    expect(id).not.toBe('a');
    expect(data.tasks.find(item => item.id === id)?.googleTask).toEqual({ accountId: 'acct', listId: 'list' });
    expect(data.tasks.find(item => item.id === 'child')?.parentTaskId).toBe(id);
    expect(data.plans[day].blocks[0].taskId).toBe(id);
    expect(data.googleTaskDeletions).toEqual(after.googleTaskDeletions);
  });

  it('undoes older steps through a new identity', () => {
    const first = store({ tasks: [task('a')] });
    const renamed = { ...first, tasks: [task('a', { title: 'second' })] };
    const now = { ...first, tasks: [task('a2', { title: 'second' })] };
    expect(undoChange(now, snapshot(first), snapshot(renamed), { renames: new Map([['a', 'a2']]) }).data.tasks)
      .toMatchObject([{ id: 'a2', title: 'a' }]);
  });

  it('brings back a mode and the default it was', () => {
    const before = store();
    const mode = { ...before.modes[0], id: 'mine', name: 'Mine' };
    before.modes = [...before.modes, mode];
    before.settings = { ...before.settings, defaultModeId: 'mine' };
    const after = { ...before, modes: before.modes.slice(0, -1), settings: { ...before.settings, defaultModeId: before.modes[0].id } };
    const next = undo(after, before, after);
    expect(next.modes.at(-1)?.id).toBe('mine');
    expect(next.settings.defaultModeId).toBe('mine');
    expect(changedItem(snapshot(before), snapshot(after))).toBe('Mine');
  });

  it('keeps other settings as they are', () => {
    const before = store({ tasks: [task('a')] });
    const after = { ...before, tasks: [] };
    const later = { ...after, settings: { ...after.settings, theme: 'dark' as const } };
    expect(undo(later, before, after).settings.theme).toBe('dark');
  });
});

describe('placing a card', () => {
  const card = { width: 332, height: 300 };
  const view = { width: 1180, height: 780, top: 58 };
  const box = (left: number, right: number, top = 200) => ({ left, right, top, bottom: top + 40 });
  it('prefers the right, then the left, then lies over at the pointer', () => {
    expect(placeCard(box(100, 500), card, view)).toEqual({ x: 510, y: 194, side: 'right' });
    expect(placeCard(box(800, 1100), card, view)).toEqual({ x: 458, y: 194, side: 'left' });
    expect(placeCard(box(80, 1160), card, view, 400)).toEqual({ x: 420, y: 194, side: 'over' });
  });
  it('stays inside the window', () => {
    expect(placeCard(box(100, 500, 760), card, view).y).toBe(468);
    expect(placeCard(box(100, 500, -300), card, view).y).toBe(58);
    expect(placeCard(box(80, 1160), card, view, 1150).x).toBe(836);
    expect(placeCard(null, card, view)).toEqual({ x: 424, y: 240, side: 'center' });
  });
});
