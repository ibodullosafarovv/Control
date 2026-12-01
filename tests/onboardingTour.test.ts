import { describe, expect, it } from 'vitest';
import { findNewBlock, findNewTask } from '../src/features/onboarding/tour';
import type { ControlAppData, TaskItem, DayPlan } from '../src/types';

describe('guided tour progress', () => {
  it('only counts a newly created task', () => {
    const tasks = [{ id: 'existing' }] as TaskItem[];
    expect(findNewTask(tasks, new Set(['existing']))).toBe(false);
    expect(findNewTask([...tasks, { id: 'new' } as TaskItem], new Set(['existing']))).toBe(true);
  });
  it('only counts a newly saved planner block', () => {
    const plans = { today: { blocks: [{ id: 'existing' }] } as DayPlan } as ControlAppData['plans'];
    expect(findNewBlock(plans, new Set(['existing']))).toBe(false);
    expect(findNewBlock(plans, new Set())).toBe(true);
    expect(findNewBlock({}, new Set())).toBe(false);
  });
});
