import type { ControlAppData } from '../../types';

export function findNewTask(tasks: ControlAppData['tasks'], initialIds: ReadonlySet<string>): boolean {
  return tasks.some(task => !initialIds.has(task.id));
}

export function findNewBlock(plans: ControlAppData['plans'], initialIds: ReadonlySet<string>): boolean {
  return Object.values(plans).some(plan => plan.blocks.some(block => !initialIds.has(block.id)));
}
