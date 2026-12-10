import type { TaskItem } from '../types';

export type QueuePriority = 'high' | 'medium' | 'low';
export const queuePriorities: QueuePriority[] = ['high', 'medium', 'low'];

export function taskQueuePriority(task: TaskItem): QueuePriority {
  return task.priority === 'high' || task.priority === 'low' ? task.priority : 'medium';
}

/** Preserve array order within each group; legacy unprioritized tasks belong to Medium. */
export function priorityQueue(tasks: TaskItem[], day: string, time: string) {
  const ordered = queuePriorities.flatMap(priority => tasks.filter(task => !task.completed && taskQueuePriority(task) === priority));
  const main = ordered.find(task => !task.scheduledDate || task.scheduledDate < day ||
    (task.scheduledDate === day && (!task.scheduledTime || task.scheduledTime <= time)));
  return { ordered, main };
}

/** Apply a move against current data, preserving concurrent changes to task fields. */
export function movePriorityTask(tasks: TaskItem[], sourceId: string, priority: QueuePriority, targetId?: string, after = false): TaskItem[] {
  const source = tasks.find(task => task.id === sourceId && !task.completed);
  if (!source || sourceId === targetId) return tasks;
  const target = targetId ? tasks.find(task => task.id === targetId && !task.completed && taskQueuePriority(task) === priority) : undefined;
  if (targetId && !target) return tasks;
  const result = tasks.filter(task => task.id !== sourceId);
  const group = result.filter(task => !task.completed && taskQueuePriority(task) === priority);
  const anchor = target ?? group[group.length - 1];
  const index = anchor ? result.indexOf(anchor) + (target ? Number(after) : 1) : result.length;
  result.splice(index, 0, { ...source, priority });
  return result;
}
