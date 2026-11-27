import { useEffect, useState } from 'react';
import type { DayPlan, ScheduleBlock } from '../../types';
import { buildPlanWithBlocks } from './planBlocks';

interface PlannerBlocksOptions {
  plans: Record<string, DayPlan>;
  selectedDate: string;
  onSavePlan: (date: string, plan: DayPlan, deletedTaskBlock?: ScheduleBlock) => void;
}

/** Owns the visible day's draft blocks and the plan save boundary. */
export function usePlannerBlocks({ plans, selectedDate, onSavePlan }: PlannerBlocksOptions) {
  const [blocks, setBlocks] = useState<ScheduleBlock[]>(plans[selectedDate]?.blocks || []);

  useEffect(() => {
    setBlocks(plans[selectedDate]?.blocks || []);
  }, [selectedDate, plans]);

  const persistBlocksForDate = (date: string, updatedBlocks: ScheduleBlock[], deletedTaskBlock?: ScheduleBlock) => {
    const plan = buildPlanWithBlocks(
      date,
      updatedBlocks,
      plans[date],
      date === selectedDate ? blocks : [],
      new Date().toISOString(),
    );
    if (date === selectedDate) setBlocks(plan.blocks);
    onSavePlan(date, plan, deletedTaskBlock);
  };

  return { blocks, persistBlocksForDate };
}
