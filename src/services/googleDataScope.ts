import type { ControlAppData, ScheduleBlock, TaskItem } from '../types';

/** Which workspace records are Google-derived. Shared by the main process and the renderer. */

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
export function isGoogleTask(task: TaskItem, blockIds: Set<string> = new Set()): boolean {
  return !!task.googleTask || isImportedGoogleTask(task) ||
    (task.source === 'calendar' && !!task.sourceId && (blockIds.has(task.sourceId) || isImportedGoogleBlockId(task.sourceId)));
}

export function googleTaskFilter(data: Pick<ControlAppData, 'plans'>): (task: TaskItem) => boolean {
  const ids = googleBlockIds(data);
  return task => isGoogleTask(task, ids);
}
