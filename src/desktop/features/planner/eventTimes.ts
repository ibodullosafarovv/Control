import type { ScheduleBlock } from '../../types';

type Times = Pick<ScheduleBlock, 'startTime' | 'endTime' | 'allDay'>;

/**
 * Whether an event would end before (or as) it starts. Google allows events
 * without a length, so one that already is that way can still be renamed.
 */
export function endsTooEarly(times: Times, before?: Times): boolean {
  if (times.allDay || times.endTime > times.startTime) return false;
  return !before || !!before.allDay || before.startTime !== times.startTime || before.endTime !== times.endTime;
}
