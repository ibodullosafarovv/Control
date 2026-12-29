import type { ControlAppData, ScheduleBlock, TaskItem } from '../types';

/** Fields that only exist because a block is linked to Google Calendar. */
export const GOOGLE_BLOCK_FIELDS = [
  'googleCalendarEventId', 'googleCalendarSyncedAt', 'googleCalendarId', 'googleEventETag',
  'googleRecurringEventId', 'googleStart', 'googleEnd', 'googleStatus', 'googleRaw',
] as const;

export function isGoogleBlock(block: ScheduleBlock): boolean {
  return block.source === 'google' || GOOGLE_BLOCK_FIELDS.some(field => block[field] !== undefined);
}

export function googleBlockIds(data: Pick<ControlAppData, 'plans'>): Set<string> {
  const ids = new Set<string>();
  for (const plan of Object.values(data.plans || {})) {
    for (const block of plan.blocks || []) if (isGoogleBlock(block)) ids.add(block.id);
  }
  return ids;
}

/** Tasks imported from Google Tasks use this ID prefix (see taskSync.importedId). */
export const isImportedGoogleTask = (task: TaskItem) => task.id.startsWith('gtask-');

/** Events imported from Google Calendar use this block ID prefix (see mapping/syncEngine). */
export const isImportedGoogleBlockId = (id?: string) => !!id && id.startsWith('gcal-');

/** `blockIds` adds Google-linked planner blocks; without it, ID prefixes still identify imports. */
export function isGoogleTask(task: TaskItem, blockIds?: ReadonlySet<string>): boolean {
  return !!task.googleTask || isImportedGoogleTask(task) ||
    (task.source === 'calendar' && !!task.sourceId && (blockIds?.has(task.sourceId) || isImportedGoogleBlockId(task.sourceId)));
}

export function googleTaskFilter(data: Pick<ControlAppData, 'plans'>): (task: TaskItem) => boolean {
  const ids = googleBlockIds(data);
  return task => isGoogleTask(task, ids);
}

/** Stands in for a Google task's name wherever the real one may not be stored or shown. */
export const GOOGLE_TASK_LABEL = 'Google task';

/** Planner blocks of a Google task. They are Control's own, but carry that task's name. */
export function googleTaskBlockFilter(data: Pick<ControlAppData, 'plans' | 'tasks'>): (block: ScheduleBlock) => boolean {
  const google = data.tasks.filter(googleTaskFilter(data));
  const taskIds = new Set(google.map(task => task.id));
  const sourceIds = new Set(google.map(task => task.sourceId).filter(Boolean));
  // Imported Google task IDs stay recognisable after the task itself is deleted.
  return block => sourceIds.has(block.id) || (!!block.taskId && (taskIds.has(block.taskId) || block.taskId.startsWith('gtask-')));
}
