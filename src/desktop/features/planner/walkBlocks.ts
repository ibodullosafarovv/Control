import { hhmmToMinutes } from '../../services/calendarGrid';
import type { DayPlan, ScheduleBlock } from '../../types';

type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

const start = (block: ScheduleBlock) => block.allDay ? -1 : hhmmToMinutes(block.startTime);
const inOrder = (blocks: readonly ScheduleBlock[] = []) => [...blocks].sort((a, b) => start(a) - start(b) || a.id.localeCompare(b.id));

/** The entry an arrow key leads to: up and down within the day, left and right to the closest time on another day. */
export function neighbour(from: ScheduleBlock, arrow: Arrow, days: readonly string[], plans: Readonly<Record<string, DayPlan>>): ScheduleBlock | undefined {
  if (arrow === 'ArrowUp' || arrow === 'ArrowDown') {
    const list = inOrder(plans[from.date]?.blocks);
    return list[list.findIndex(block => block.id === from.id) + (arrow === 'ArrowDown' ? 1 : -1)];
  }
  const index = days.indexOf(from.date);
  const ahead = arrow === 'ArrowRight' ? days.slice(index + 1) : days.slice(0, Math.max(0, index)).reverse();
  const day = ahead.find(date => plans[date]?.blocks.length);
  return day === undefined ? undefined : inOrder(plans[day].blocks)
    .reduce((best, block) => Math.abs(start(block) - start(from)) < Math.abs(start(best) - start(from)) ? block : best);
}

/** Where the arrows begin: the next entry from now on, otherwise the first one shown. */
export function firstBlock(days: readonly string[], plans: Readonly<Record<string, DayPlan>>, today: string, now: number): ScheduleBlock | undefined {
  const ahead = days.includes(today) ? inOrder(plans[today]?.blocks).find(block => hhmmToMinutes(block.endTime) > now) : undefined;
  return ahead ?? days.flatMap(date => inOrder(plans[date]?.blocks))[0];
}
