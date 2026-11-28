import { useEffect, useState } from 'react';
import type { DayPlan, ScheduleBlock } from '../../types';
import type { TaskDestination } from '../../services/googleTaskData';
import { buildPlanWithBlocks } from './planBlocks';

export interface PlannerSaveOptions {
  deletedTaskBlock?: ScheduleBlock;
  movedFrom?: { date: string; blockId: string };
  googleTask?: { blockId: string; destination: TaskDestination };
}

interface PlannerBlocksOptions {
  plans: Record<string, DayPlan>;
  selectedDate: string;
  onSavePlan: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
}

/** Owns the visible day's draft blocks and the plan save boundary. */
export function usePlannerBlocks({ plans, selectedDate, onSavePlan }: PlannerBlocksOptions) {
  const [blocks, setBlocks] = useState<ScheduleBlock[]>(plans[selectedDate]?.blocks || []);

  useEffect(() => {
    setBlocks(plans[selectedDate]?.blocks || []);
  }, [selectedDate, plans]);

  const persistBlocksForDate = (date: string, updatedBlocks: ScheduleBlock[], options?: PlannerSaveOptions) => {
    const plan = buildPlanWithBlocks(
      date,
      updatedBlocks,
      plans[date],
      date === selectedDate ? blocks : [],
      new Date().toISOString(),
    );
    if (date === selectedDate) setBlocks(plan.blocks);
    onSavePlan(date, plan, options);
  };

  return { blocks, persistBlocksForDate };
}
