import { describe, expect, it } from 'vitest';
import { getTaskCyclePlan } from '../src/features/planner/taskCyclePlan';
import { completePlannerBlock, savePlan } from '../src/features/planner/savePlan';
import { controlAppData } from '../electron/ipcModels';
import { INITIAL_APP_DATA } from '../src/services/defaultData';
import { deleteTasksFromData } from '../src/services/googleTaskData';
import type { ControlAppData, DayPlan, ScheduleBlock, TaskItem } from '../src/types';

const date = '2026-11-29';
const now = '2026-11-29T12:00:00Z';

function task(overrides: Partial<TaskItem> = {}): TaskItem {
  return { id: 'manual-1', title: 'Read', order: 0, createdAt: now, completed: false, ...overrides };
}

function block(overrides: Partial<ScheduleBlock> = {}): ScheduleBlock {
  return {
    id: 'planner-1', date, startTime: '09:00', endTime: '10:00', kind: 'task',
    modeId: '', modeName: 'Read', modeIcon: '', modeColor: '', workDuration: 60,
    breakDuration: 0, cycles: 1, status: 'approved', ...overrides,
  };
}

function plan(blocks: ScheduleBlock[], day = date): DayPlan {
  return { date: day, blocks, goals: [], timeWindows: [], isApproved: true, updatedAt: now };
}

function data(tasks: TaskItem[], blocks: ScheduleBlock[] = []): ControlAppData {
  return { ...structuredClone(INITIAL_APP_DATA), tasks, plans: { [date]: plan(blocks) } };
}

describe('task and Planner lifecycle', () => {
  it('keeps independently created tasks with the same title as a Planner block', () => {
    const first = task();
    const second = task({ id: 'manual-2', order: 1, cyclesCompleted: 1 });
    const result = savePlan(data([first, second]), date, plan([block()]), undefined, {});
    expect(result.tasks).toEqual([
      first, second, expect.objectContaining({ id: 'task-cal-planner-1', sourceId: 'planner-1' }),
    ]);
  });

  it('preserves a mirror’s newer title, mode, and completion when an unrelated block is saved', () => {
    const existing = block();
    const latest = task({
      id: 'legacy-mirror', source: 'calendar', sourceId: existing.id, title: 'Edited in Tasks',
      modeId: 'other-mode', completed: true, completedAt: now, cyclesCompleted: 2, controlMinutes: 90,
    });
    const result = savePlan(data([latest], [existing]), date,
      plan([existing, block({ id: 'event', kind: 'event' })]), undefined, {});
    expect(result.tasks).toEqual([latest]);
  });

  it('keeps Planner history after clearing a completed mirror without recreating the task on save', () => {
    const finished = block({ status: 'completed' });
    const completed = task({ id: 'task-cal-planner-1', source: 'calendar', sourceId: finished.id, completed: true });
    const cleared = deleteTasksFromData(data([completed], [finished]), item => item.completed, { keepPlannerBlocks: true });
    const result = savePlan(cleared, date,
      plan([finished, block({ id: 'event', kind: 'event' })]), undefined, {});
    expect(result.plans[date].blocks).toContainEqual(finished);
    expect(result.tasks).toEqual([]);
  });

  it('removes unfinished legacy mirrors when their Planner block is deleted', () => {
    const original = block();
    const legacy = task({ id: 'legacy-id', source: 'calendar', sourceId: original.id });
    const independent = task({ id: 'independent', title: legacy.title });
    const result = savePlan(data([legacy, independent], [original]), date, plan([]),
      { baseBlocks: [original], deletedTaskBlock: original }, {});
    expect(result.tasks).toEqual([independent]);
  });

  it('keeps completed legacy mirrors as independent task history on deletion', () => {
    const original = block();
    const legacy = task({ id: 'legacy-id', source: 'calendar', sourceId: original.id, completed: true });
    const result = savePlan(data([legacy], [original]), date, plan([]),
      { baseBlocks: [original], deletedTaskBlock: original }, {});
    expect(result.tasks).toEqual([{ ...legacy, source: 'manual', sourceId: undefined }]);
  });

  it('finds gaps before and between placed cycles even with duplicate placements and completed progress', () => {
    const result = getTaskCyclePlan(task({ cycles: 6, cyclesCompleted: 1 }), [1, 3, 3, 6, 9]);
    expect(result).toMatchObject({ total: 6, done: 1, remaining: 3, missingIndices: [2, 4, 5] });
  });

  it('keeps concurrent block and task edits when a stale inspector changes another field', () => {
    const original = block({ description: 'Original notes' });
    const expected = task({ source: 'calendar', sourceId: original.id, description: original.description });
    const latest = { ...expected, title: 'New task title', completed: true, completedAt: now };
    const currentBlock = { ...original, status: 'completed' as const, googleCalendarEventId: 'kept-id' };
    const result = savePlan(data([latest], [currentBlock]), date,
      plan([{ ...original, modeName: 'Stale title edit', description: 'Planner notes' }]),
      { editedBlock: original, expectedTask: expected, baseBlocks: [currentBlock] }, {});
    expect(result.tasks).toEqual([{ ...latest, description: 'Planner notes' }]);
    expect(result.plans[date].blocks[0]).toMatchObject({
      status: 'completed', googleCalendarEventId: 'kept-id', description: 'Planner notes',
    });
  });

  it('preserves blocks added concurrently and drops stale edits and placements for deleted tasks', () => {
    const removed = task({ source: 'calendar', sourceId: 'planner-1' });
    const prior = block();
    const concurrent = block({ id: 'incoming', kind: 'event' });
    const deleted = deleteTasksFromData(data([removed], [prior, concurrent]), () => true);
    const result = savePlan(deleted, date,
      plan([{ ...prior, modeName: 'Stale edit' }, block({ id: 'new-cycle', taskId: removed.id, cycleIndex: 1 })]),
      { baseBlocks: [prior], editedBlock: prior, expectedTask: removed }, {});
    expect(result.plans[date].blocks).toEqual([concurrent]);
    expect(result.tasks).toEqual([]);
  });

  it('moves a legacy mirror across dates atomically and preserves its persisted task data', () => {
    const original = block({ kind: undefined });
    const legacy = task({
      id: 'previously-adopted', source: 'calendar', sourceId: original.id, description: 'Keep my notes',
      createdAt: '2024-01-01T10:00:00Z', doneCount: 15, targetCount: 30, controlMinutes: 122,
    });
    const fromDisk = JSON.parse(JSON.stringify(data([legacy], [original]))) as ControlAppData;
    const nextDay = '2026-11-30';
    const moved = { ...original, date: nextDay };
    const result = savePlan(fromDisk, nextDay, plan([moved], nextDay), {
      baseBlocks: [], movedFrom: { date, blockId: original.id }, editedBlock: original,
    }, {});
    expect(result.plans[date].blocks).toEqual([]);
    expect(result.plans[nextDay].blocks[0].id).toBe(original.id);
    expect(result.tasks).toEqual([{ ...legacy, scheduledDate: nextDay, scheduledTime: original.startTime }]);
    expect(controlAppData(JSON.parse(JSON.stringify(result)))).toBe(true);
    const completed = completePlannerBlock(result, original.id, date);
    expect(completed.tasks[0]).toMatchObject({ id: legacy.id, completed: true, doneCount: 15, controlMinutes: 122 });
    expect(completed.plans[nextDay].blocks[0].status).toBe('completed');
  });

  it('places the missing cycle numbers and rejects another save of the same placement', () => {
    const native = task({ cycles: 4, cyclesCompleted: 1 });
    const existing = block({ taskId: native.id, cycleIndex: 3 });
    const missing = getTaskCyclePlan(native, [3]).missingIndices;
    const additions = missing.map(index => block({ id: `cycle-${index}`, taskId: native.id, cycleIndex: index }));
    const initial = data([native], [existing]);
    const opts = { baseBlocks: [existing], expectedTask: native, placingCycles: true };
    const once = savePlan(initial, date, plan([existing, ...additions]), opts, {});
    const duplicate = additions.map(item => ({ ...item, id: `${item.id}-retry` }));
    const twice = savePlan(once, date, plan([existing, ...duplicate]), opts, {});
    expect(twice.plans[date].blocks.map(item => item.cycleIndex)).toEqual([3, 2, 4]);
    expect(twice.tasks).toHaveLength(1);
  });

});
