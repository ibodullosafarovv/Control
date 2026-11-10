import type { DayPlan, ScheduleBlock } from '../types';
import { blockKindOf } from './scheduleBlockKind';

export const clockMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};
const clockText = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Preview only: preserve fixed events, completed work, Google entries and active blocks. */
export function replanRemainingDay(plan: DayPlan, now: Date, activeBlockId?: string) {
  const movable = (b: ScheduleBlock) => blockKindOf(b) === 'task' && b.status !== 'completed' &&
    !b.allDay && b.source !== 'google' && !b.googleCalendarEventId && b.id !== activeBlockId &&
    clockMinutes(b.endTime) > clockMinutes(b.startTime);
  const fixed = plan.blocks.filter(b => !movable(b));
  const occupied = fixed.map(b => b.allDay ? [0, 1440] : [clockMinutes(b.startTime), clockMinutes(b.endTime)]);
  const changes: { id: string; title: string; before: string; after: string }[] = [];
  const unscheduled: string[] = [];
  const replacements = new Map<string, ScheduleBlock>();
  let cursor = Math.ceil((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
  for (const block of plan.blocks.filter(movable).sort((a, b) => a.startTime.localeCompare(b.startTime))) {
    const duration = clockMinutes(block.endTime) - clockMinutes(block.startTime);
    let start = cursor;
    let overlap: number[] | undefined;
    while ((overlap = occupied.find(([a, b]) => start < b && start + duration > a))) start = overlap[1];
    if (start + duration > 1439) { unscheduled.push(block.id); occupied.push([clockMinutes(block.startTime), clockMinutes(block.endTime)]); continue; }
    const moved = { ...block, startTime: clockText(start), endTime: clockText(start + duration), updatedAt: now.toISOString() };
    replacements.set(block.id, moved);
    occupied.push([start, start + duration]);
    cursor = start + duration;
    if (moved.startTime !== block.startTime) changes.push({ id: block.id, title: block.taskTitle || block.modeName, before: `${block.startTime}–${block.endTime}`, after: `${moved.startTime}–${moved.endTime}` });
  }
  return { plan: { ...plan, blocks: plan.blocks.map(b => replacements.get(b.id) || b), updatedAt: now.toISOString() }, changes, unscheduled };
}
