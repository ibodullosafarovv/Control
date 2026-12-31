import { tr } from '../language';
import { ScheduleBlock, ScheduleBlockKind } from '../types';

/**
 * Day-planner entry kinds.
 *
 * `task` is the default for missing `kind` so older persisted plans keep the
 * original behavior (mirror into the task queue, run the timer when a mode is
 * attached). Events and reminders are calendar-only.
 */
export const DEFAULT_SCHEDULE_BLOCK_KIND: ScheduleBlockKind = 'task';

export const SCHEDULE_BLOCK_KIND_ORDER: ScheduleBlockKind[] = ['task', 'event', 'reminder'];

export const SCHEDULE_BLOCK_KIND_LABELS: Record<ScheduleBlockKind, string> = {
  get task() { return tr("Task"); },
  get event() { return tr("Event"); },
  get reminder() { return tr("Reminder"); },
};

/** Normalize a persisted block kind, defaulting legacy rows to `task`. */
export function blockKindOf(
  block: Pick<ScheduleBlock, 'kind'> | null | undefined
): ScheduleBlockKind {
  return block?.kind ?? DEFAULT_SCHEDULE_BLOCK_KIND;
}

/** True when this entry should appear in the Tasks queue. */
export function blockMirrorsTask(
  block: Pick<ScheduleBlock, 'kind'> | null | undefined
): boolean {
  return blockKindOf(block) === 'task';
}

/** True when the entry may run/link a Control timer. */
export function blockCanUseTimer(
  block: Pick<ScheduleBlock, 'kind'> | null | undefined
): boolean {
  return blockKindOf(block) === 'task';
}

/** True when the entry is calendar-only (event or reminder). */
export function blockIsCalendarOnly(
  block: Pick<ScheduleBlock, 'kind'> | null | undefined
): boolean {
  return !blockMirrorsTask(block);
}
