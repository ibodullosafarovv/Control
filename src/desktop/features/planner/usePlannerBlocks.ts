import type { DayPlan, ScheduleBlock, TaskItem } from '../../types';
import type { TaskDestination } from '../../services/googleTaskData';
import type { TaskTiming } from '../../services/taskTiming';

export interface PlannerSaveOptions {
  baseBlocks?: ScheduleBlock[];
  placingCycles?: boolean;
  editedBlock?: ScheduleBlock;
  expectedTask?: TaskItem;
  deletedTaskBlock?: ScheduleBlock;
  /** Length chosen for a task being created in the Planner. */
  newTaskTiming?: { blockId: string; timing: TaskTiming };
  movedFrom?: { date: string; blockId: string };
  /** Saves with the same key that follow each other quickly are one step for Undo. */
  undoKey?: string;
  googleTask?: { blockId: string; destination: TaskDestination };
}

interface PlannerBlocksOptions {
  plans: Record<string, DayPlan>;
  selectedDate: string;
  onSavePlan: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
}

/** Send the draft with the exact block list used to build it. */
export function usePlannerBlocks({ plans, selectedDate, onSavePlan }: PlannerBlocksOptions) {
  const blocks = plans[selectedDate]?.blocks ?? [];
  const persistBlocksForDate = (date: string, updatedBlocks: ScheduleBlock[], options?: PlannerSaveOptions) => {
    const current = plans[date];
    onSavePlan(date, {
      date, goals: current?.goals ?? [], timeWindows: current?.timeWindows ?? [],
      blocks: updatedBlocks, isApproved: true, updatedAt: new Date().toISOString(),
    }, { ...options, baseBlocks: current?.blocks ?? [] });
  };

  return { blocks, persistBlocksForDate };
}
