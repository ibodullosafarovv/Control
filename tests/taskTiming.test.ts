import { describe, expect, it } from 'vitest';
import { savePlan } from '../src/desktop/features/planner/savePlan';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { saveTaskWithPlannerLink, taskPlannerScheduleError } from '../src/desktop/services/googleTaskData';
import { normalizeData } from '../src/desktop/services/storage';
import { fitBlockToTiming, taskTiming } from '../src/desktop/services/taskTiming';
import { deleteMode, modeUsage } from '../src/desktop/services/modeDeletion';
import { applyGoogleTaskChanges } from '../src/desktop/services/googleTaskData';
import type { ControlAppData, DayPlan, ScheduleBlock, TaskItem } from '../src/desktop/types';

const future = '2099-05-04';
const past = '2020-05-04';
const now = '2026-12-28T12:00:00Z';
const mode = { ...INITIAL_APP_DATA.modes[0], id: 'study', workDuration: 40, breakDuration: 8, cycles: 3 };

const task = (overrides: Partial<TaskItem> = {}): TaskItem =>
  ({ id: 'essay', title: 'Essay', order: 0, createdAt: now, completed: false, workMinutes: 50, breakMinutes: 10, cycles: 2, ...overrides });
const block = (overrides: Partial<ScheduleBlock> = {}): ScheduleBlock => ({
  id: 'one', date: future, startTime: '09:00', endTime: '09:50', kind: 'task', modeId: 'study', modeName: 'Essay · Cycle 1/2',
  modeIcon: '', modeColor: '', workDuration: 50, breakDuration: 0, cycles: 1, status: 'approved',
  taskId: 'essay', cycleIndex: 1, cyclesTotal: 2, ...overrides,
});
const plan = (blocks: ScheduleBlock[], date = future): DayPlan =>
  ({ date, blocks, goals: [], timeWindows: [], isApproved: true, updatedAt: now });
const data = (tasks: TaskItem[], ...plans: DayPlan[]): ControlAppData => ({
  ...structuredClone(INITIAL_APP_DATA), modes: [mode], tasks, plans: Object.fromEntries(plans.map(item => [item.date, item])),
});

describe('task time has one home', () => {
  it('uses the task first, then its own mode, then the defaults', () => {
    expect(taskTiming(task({ modeId: 'study' }), [mode])).toEqual({ work: 50, rest: 10, cycles: 2 });
    const bare = { workMinutes: undefined, breakMinutes: undefined, cycles: undefined };
    expect(taskTiming(task({ ...bare, modeId: 'study' }), [mode])).toEqual({ work: 40, rest: 8, cycles: 3 });
    expect(taskTiming(task(bare), [mode])).toEqual({ work: 25, rest: 5, cycles: 1 });
  });

  it('sizes whole-task, single-cycle and timer-free blocks', () => {
    const timing = { work: 50, rest: 10, cycles: 2 };
    expect(fitBlockToTiming(block(), timing)).toMatchObject({ endTime: '09:50', workDuration: 50, breakDuration: 0, cycles: 1 });
    expect(fitBlockToTiming(block({ cycleIndex: undefined }), timing)).toMatchObject({ endTime: '10:50', workDuration: 50, breakDuration: 10, cycles: 2 });
    expect(fitBlockToTiming(block({ cycleIndex: undefined, modeId: '' }), timing)).toMatchObject({ endTime: '10:50', workDuration: 0, cycles: 1 });
    expect(fitBlockToTiming(block({ startTime: '23:30' }), timing)).toBeUndefined();
  });

  it('resizes upcoming blocks with the task and leaves finished and past ones alone', () => {
    const done = block({ id: 'done', status: 'completed' });
    const old = block({ id: 'old', date: past });
    const other = block({ id: 'other', taskId: 'different' });
    const saved = saveTaskWithPlannerLink(data([task()], plan([done, block(), other]), plan([old], past)), task({ workMinutes: 30 }));
    expect(saved.plans[future].blocks[0]).toEqual(done);
    expect(saved.plans[future].blocks[1]).toMatchObject({ startTime: '09:00', endTime: '09:30', workDuration: 30 });
    expect(saved.plans[future].blocks[2]).toEqual(other);
    expect(saved.plans[past].blocks).toEqual([old]);
  });

  it('removes blocks for cycles the task no longer has and follows the remaining one', () => {
    const second = block({ id: 'two', cycleIndex: 2, startTime: '08:00', endTime: '08:50' });
    const before = task({ scheduledDate: future, scheduledTime: '08:00' });
    const saved = saveTaskWithPlannerLink(data([before], plan([block(), second])), { ...before, cycles: 1 });
    expect(saved.plans[future].blocks).toEqual([expect.objectContaining({ id: 'one', modeName: 'Essay', cyclesTotal: 1 })]);
    expect(saved.tasks[0]).toMatchObject({ scheduledDate: future, scheduledTime: '09:00' });
  });

  it('refuses a time that would push a planned block past midnight', () => {
    const current = data([task()], plan([block({ startTime: '23:00', endTime: '23:50' })]));
    const longer = task({ workMinutes: 90 });
    expect(taskPlannerScheduleError(current, task(), longer)).toContain('midnight');
    expect(saveTaskWithPlannerLink(current, longer)).toBe(current);
  });

  it('gives a task created in the Planner the chosen time', () => {
    const fresh = block({ id: 'new', taskId: undefined, cycleIndex: undefined, cyclesTotal: undefined, modeId: '', endTime: '10:50', workDuration: 0 });
    const timing = { work: 50, rest: 10, cycles: 2 };
    const chosen = savePlan(data([]), future, plan([fresh]), { newTaskTiming: { blockId: 'new', timing } }, {});
    expect(chosen.tasks[0]).toMatchObject({ workMinutes: 50, breakMinutes: 10, cycles: 2 });
    const fromTemplate = savePlan(data([]), future, plan([fresh]), undefined, {});
    expect(fromTemplate.tasks[0]).toMatchObject({ workMinutes: 110, cycles: 1 });
  });

  it('clears the planned time when its block is deleted, keeping a Google due date', () => {
    const scheduled = task({ scheduledDate: future, scheduledTime: '09:00' });
    const removed = savePlan(data([scheduled], plan([block()])), future, plan([]), undefined, {}).tasks[0];
    expect([removed.scheduledDate, removed.scheduledTime]).toEqual([undefined, undefined]);
    const google = { ...scheduled, googleTask: { accountId: 'a', listId: 'l' } };
    const kept = savePlan(data([google], plan([block()])), future, plan([]), undefined, {}).tasks[0];
    expect([kept.scheduledDate, kept.scheduledTime]).toEqual([future, undefined]);
  });

  it('folds old estimates and Planner lengths into the task once', () => {
    const bare = { workMinutes: undefined, breakMinutes: undefined, cycles: undefined };
    const loaded = normalizeData(data([
      task({ ...bare, id: 'estimated', estimateMinutes: 90 }),
      task({ id: 'timed', estimateMinutes: 90 }),
      task({ ...bare, id: 'mirror', source: 'calendar', sourceId: 'one', estimateMinutes: 15 }),
    ], plan([block({ taskId: undefined, cycleIndex: undefined, endTime: '10:15' })])));
    expect(loaded.tasks.map(item => item.workMinutes)).toEqual([90, 50, 75]);
    expect(loaded.tasks.some(item => 'estimateMinutes' in item)).toBe(false);
    expect(normalizeData(loaded).tasks).toEqual(loaded.tasks);
  });
});

describe('task name and mode have one home', () => {
  const deep = { ...mode, id: 'deep', name: 'Deep', icon: 'Brain', color: '#111111' };
  const withModes = (tasks: TaskItem[], ...plans: DayPlan[]) => ({ ...data(tasks, ...plans), modes: [mode, deep] });
  const studyTask = task({ modeId: 'study' });
  const second = block({ id: 'two', cycleIndex: 2, startTime: '11:00', endTime: '11:50', modeName: 'Essay · Cycle 2/2' });

  it('carries a task edit to its upcoming blocks and leaves history alone', () => {
    const done = block({ id: 'done', status: 'completed' });
    const saved = saveTaskWithPlannerLink(withModes([studyTask], plan([done, block(), second])), { ...studyTask, title: 'History essay', modeId: 'deep' });
    expect(saved.plans[future].blocks[0]).toEqual(done);
    expect(saved.plans[future].blocks.slice(1)).toEqual([
      expect.objectContaining({ modeName: 'History essay · Cycle 1/2', modeId: 'deep', modeIcon: 'Brain', endTime: '09:50' }),
      expect.objectContaining({ modeName: 'History essay · Cycle 2/2', modeId: 'deep', startTime: '11:00' }),
    ]);
  });

  it('carries a block edit to the task and its other blocks', () => {
    const current = withModes([studyTask], plan([block(), second]));
    const edited = block({ modeName: 'Bio essay · Cycle 1/2', modeId: 'deep' });
    const saved = savePlan(current, future, plan([edited, second]), { editedBlock: block(), expectedTask: studyTask }, {});
    expect(saved.tasks[0]).toMatchObject({ title: 'Bio essay', modeId: 'deep' });
    expect(saved.plans[future].blocks[1]).toMatchObject({ modeName: 'Bio essay · Cycle 2/2', modeId: 'deep' });
  });

  it('does not touch the task when a block only moves', () => {
    const moved = block({ startTime: '13:00', endTime: '13:50' });
    const saved = savePlan(withModes([studyTask], plan([block(), second])), future, plan([moved, second]), undefined, {});
    expect(saved.tasks[0]).toBe(studyTask);
    expect(saved.plans[future].blocks[1]).toEqual(second);
  });

  it('turns the timer off and on with the mode', () => {
    const none = saveTaskWithPlannerLink(withModes([studyTask], plan([block()])), { ...studyTask, modeId: undefined });
    expect(none.plans[future].blocks[0]).toMatchObject({ modeId: '', timerEnabled: false, workDuration: 0, endTime: '09:50' });
    const back = saveTaskWithPlannerLink(none, studyTask).plans[future].blocks[0];
    expect(back).toMatchObject({ modeId: 'study', workDuration: 50 });
    expect(back.timerEnabled).toBeUndefined();
  });

  it('follows a rename made in Google', () => {
    const google = { ...studyTask, googleTask: { accountId: 'a', listId: 'l', remoteId: 'r' } };
    const result = applyGoogleTaskChanges(withModes([google], plan([block()])), {
      requestId: 'x', upserts: [], removals: [], taskChanges: [{ localId: 'essay', expected: google, task: { ...google, title: 'Renamed' } }],
    });
    expect(result?.plans[future].blocks[0].modeName).toBe('Renamed · Cycle 1/2');
  });

  it('reports what uses a mode and moves it to the default on deletion', () => {
    const bare = task({ modeId: 'study', workMinutes: undefined });
    const old = block({ id: 'old', date: past });
    const current = { ...withModes([bare], plan([block()]), plan([old], past)), settings: { ...INITIAL_APP_DATA.settings, defaultModeId: 'study' } };
    expect(modeUsage(current, 'study')).toEqual(['1 task', '1 planned session']);
    expect(modeUsage(current, 'deep')).toEqual([]);
    const result = deleteMode(current, 'study');
    expect(result.settings.defaultModeId).toBe('deep');
    expect(result.tasks[0]).toMatchObject({ modeId: 'deep', workMinutes: 40 });
    expect(result.plans[future].blocks[0].modeId).toBe('deep');
    expect(result.plans[past].blocks[0]).toEqual(old);
    expect(deleteMode({ ...current, modes: [mode] }, 'study').modes).toHaveLength(1);
  });
});
