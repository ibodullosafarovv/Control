import { describe, expect, it } from 'vitest';
import { INITIAL_APP_DATA } from '../src/services/defaultData';
import { isOnboardingStepComplete, selectOnboardingProgress } from '../src/features/onboarding/progress';
import type { ControlAppData, ScheduleBlock } from '../src/types';

describe('first-run guide progress', () => {
  const modeIds = INITIAL_APP_DATA.modes.map((mode) => mode.id);
  const taskIds = INITIAL_APP_DATA.tasks.map((task) => task.id);

  it('ignores existing items and requires a named new mode', () => {
    const initial = selectOnboardingProgress(INITIAL_APP_DATA, modeIds, taskIds);
    expect(initial.createdMode).toBeUndefined();
    expect(isOnboardingStepComplete('modes', initial)).toBe(false);
    const data: ControlAppData = { ...INITIAL_APP_DATA, modes: [...INITIAL_APP_DATA.modes, { ...INITIAL_APP_DATA.modes[0], id: 'new', name: ' Custom Mode ' }] };
    expect(selectOnboardingProgress(data, modeIds, taskIds).modeReady).toBe(false);
    data.modes[data.modes.length - 1] = { ...data.modes[data.modes.length - 1], name: 'Writing' };
    expect(selectOnboardingProgress(data, modeIds, taskIds).modeReady).toBe(true);
  });

  it('requires a new task linked to that mode and a planned block for that task', () => {
    const mode = { ...INITIAL_APP_DATA.modes[0], id: 'new', name: 'Writing' };
    const task = { ...INITIAL_APP_DATA.tasks[0], id: 'task-new', modeId: mode.id };
    const block = { id: 'block-new', taskId: task.id } as ScheduleBlock;
    const data: ControlAppData = { ...INITIAL_APP_DATA, modes: [...INITIAL_APP_DATA.modes, mode], tasks: [...INITIAL_APP_DATA.tasks, task] };
    const unplanned = selectOnboardingProgress(data, modeIds, taskIds);
    expect(isOnboardingStepComplete('tasks', unplanned)).toBe(true);
    expect(isOnboardingStepComplete('planner', unplanned)).toBe(false);
    const planned = selectOnboardingProgress({ ...data, plans: { '2026-11-03': { date: '2026-11-03', goals: [], timeWindows: [], blocks: [block], isApproved: true, updatedAt: '' } } }, modeIds, taskIds);
    expect(isOnboardingStepComplete('planner', planned)).toBe(true);
  });
});
