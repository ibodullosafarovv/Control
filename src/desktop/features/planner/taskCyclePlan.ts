import { clampCycles } from '../../services/sessionFlow';
import type { TaskItem } from '../../types';

export function getTaskCyclePlan(task: Pick<TaskItem, 'cycles' | 'cyclesCompleted'>, placed: number[], hasFreeBlock = false) {
  const total = clampCycles(Math.floor(task.cycles ?? 1), 1);
  const done = Math.min(total, Math.max(0, Math.floor(task.cyclesCompleted || 0)));
  const occupied = new Set(placed);
  const missingIndices: number[] = [];
  for (let index = done + 1; index <= total; index++) {
    if (!occupied.has(index)) missingIndices.push(index);
  }
  return { total, done, missingIndices, remaining: missingIndices.length, hasFreeBlock };
}
