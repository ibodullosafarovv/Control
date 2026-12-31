import { hhmmToMinutes, minutesToHHMM } from '../../services/calendarGrid';
import { blockKindOf } from '../../services/scheduleBlockKind';
import { fitBlockToTiming, taskTiming, timingWall } from '../../services/taskTiming';
import type { ScheduleBlock, StudyMode, TaskItem } from '../../types';

const LAST_MINUTE = 24 * 60 - 1;
const EVENT_MINUTES = 60;
// Google's own copy of the old times would win over the new ones.
const newTimes = { googleStart: undefined, googleEnd: undefined };

/** A reminder needs a time, and so does one cycle of a task. */
export function canBeWholeDay(block: ScheduleBlock): boolean {
  return blockKindOf(block) !== 'reminder' && block.cycleIndex == null;
}

export function toWholeDay(block: ScheduleBlock, date: string): ScheduleBlock {
  return { ...block, ...newTimes, date, startTime: '00:00', endTime: '23:59', allDay: true, timerEnabled: false };
}

/** Give something for the whole day a time. A task takes its own length, an event an hour. Undefined when it is longer than a day. */
export function toTimed(block: ScheduleBlock, date: string, start: number, task: TaskItem | undefined, modes: readonly StudyMode[]): ScheduleBlock | undefined {
  const timed = { ...block, ...newTimes, date, allDay: undefined };
  const isTask = blockKindOf(block) === 'task';
  const timing = taskTiming(task ?? {}, modes);
  const length = isTask ? timingWall(timing) : EVENT_MINUTES;
  if (length > LAST_MINUTE) return undefined;
  const from = Math.max(0, Math.min(start, LAST_MINUTE - length));
  timed.startTime = minutesToHHMM(from);
  timed.endTime = minutesToHHMM(from + length);
  // Without a mode there is no timer. With one it comes back.
  return isTask ? fitBlockToTiming({ ...timed, timerEnabled: block.modeId ? undefined : false }, timing) : timed;
}

/** The same length, moved, and kept inside the day. */
export function shiftTimes(block: Pick<ScheduleBlock, 'startTime' | 'endTime'>, minutes: number): { start: number; end: number } {
  const from = hhmmToMinutes(block.startTime);
  const length = Math.max(0, hhmmToMinutes(block.endTime) - from);
  const start = Math.max(0, Math.min(from + minutes, LAST_MINUTE - length));
  return { start, end: start + length };
}
