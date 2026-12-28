import type { TaskItem, TaskReviewState } from '../types';
import { localDayKey } from './progress';

const MIN_INTERVAL = 1;
const MAX_INTERVAL = 365;

function parseDayKey(dayKey: string): Date {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(dayKey: string, days: number): string {
  const d = parseDayKey(dayKey);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
}

function clampInterval(n: number): number {
  if (!Number.isFinite(n)) return MIN_INTERVAL;
  return Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, Math.round(n)));
}

/**
 * Grade a review with a 1-5 quality score (SM-2 lite).
 * Success (quality >= 3) advances reps and grows the interval: slowly for
 * Hard (3), normally for Good (4), faster for Easy (5);
 * failure resets reps and restores a 1-day interval.
 * Pure: never mutates its input.
 */
export function gradeReview(
  prev: { intervalDays: number; reps: number } | undefined,
  quality: 1 | 2 | 3 | 4 | 5,
  todayDayKey: string
): TaskReviewState {
  if (quality < 3) {
    return { intervalDays: 1, dueDay: addDays(todayDayKey, 1), reps: 0 };
  }
  const repsAfter = (prev?.reps ?? 0) + 1;
  const { first, second, growth } = quality === 3
    ? { first: 1, second: 2, growth: 1.2 }
    : quality === 4
      ? { first: 1, second: 3, growth: 2.2 }
      : { first: 3, second: 5, growth: 3 };
  const previous = prev?.intervalDays ?? 1;
  let grown = Math.round(previous * growth);
  // Short intervals round back to themselves; Hard should still move forward.
  if (quality === 3) grown = Math.max(previous + 1, grown);
  const intervalDays = clampInterval(
    repsAfter === 1 ? first : repsAfter === 2 ? Math.max(second, grown) : grown
  );
  return { intervalDays, dueDay: addDays(todayDayKey, intervalDays), reps: repsAfter };
}

/** Review tasks due on or before `todayDayKey`, excluding completed ones. */
export function dueReviews(tasks: TaskItem[], todayDayKey: string): TaskItem[] {
  return tasks
    .filter((t) => !t.completed && t.review !== undefined && t.review.dueDay <= todayDayKey)
    .sort((a, b) => {
      if (a.review!.dueDay !== b.review!.dueDay) {
        return a.review!.dueDay < b.review!.dueDay ? -1 : 1;
      }
      return a.order - b.order;
    });
}

/** Attach fresh review state (due immediately) without mutating the task. */
export function startReviewing(task: TaskItem, todayDayKey: string): TaskItem {
  return {
    ...task,
    review: { intervalDays: 1, dueDay: todayDayKey, reps: 0 },
  };
}
