import { describe, expect, it } from 'vitest';
import { buildPlanWithBlocks } from '../src/desktop/features/planner/planBlocks';
import type { DayPlan, ScheduleBlock } from '../src/desktop/types';

const date = '2026-11-03';
const now = '2026-11-03T11:00:00.000Z';
const original: ScheduleBlock = {
  id: 'block-1', date, startTime: '09:00', endTime: '10:00',
  modeId: 'mode-1', modeName: 'Focus', modeIcon: '', modeColor: '',
  workDuration: 60, breakDuration: 0, cycles: 1, status: 'approved',
  createdAt: '2026-11-01T09:00:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z',
};
const existing: DayPlan = { date, goals: [], timeWindows: [], blocks: [original], isApproved: false, updatedAt: 'old' };

describe('planner block persistence', () => {
  it('preserves block timestamps for local-only changes while approving the plan', () => {
    const changed = { ...original, cycles: 2 };
    const plan = buildPlanWithBlocks(date, [changed], existing, [], now);
    expect(plan.blocks[0]).toEqual(changed);
    expect(plan.isApproved).toBe(true);
    expect(plan.updatedAt).toBe(now);
    expect(plan.goals).toBe(existing.goals);
    expect(plan.timeWindows).toBe(existing.timeWindows);
  });

  it('stamps calendar edits and retains the original creation time', () => {
    const plan = buildPlanWithBlocks(date, [{ ...original, endTime: '10:30' }], existing, [], now);
    expect(plan.blocks[0].createdAt).toBe(original.createdAt);
    expect(plan.blocks[0].updatedAt).toBe(now);
  });

  it('stamps new blocks and uses the selected-day fallback when no plan exists', () => {
    const newBlock = { ...original, id: 'block-2', createdAt: undefined, updatedAt: undefined };
    const created = buildPlanWithBlocks(date, [newBlock], undefined, [], now);
    expect(created.blocks[0].createdAt).toBe(now);
    expect(created.blocks[0].updatedAt).toBe(now);
    const fallback = buildPlanWithBlocks(date, [{ ...original, cycles: 3 }], undefined, [original], now);
    expect(fallback.blocks[0].updatedAt).toBe(original.updatedAt);
  });
});
