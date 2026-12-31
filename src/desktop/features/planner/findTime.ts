import type { ControlAppData, GoogleSyncStatus, ScheduleBlock, TaskItem } from '../../types';
import { hhmmToMinutes, minutesToHHMM } from '../../services/calendarGrid';
import { blockMirrorsTask } from '../../services/scheduleBlockKind';
import { fitBlockToTiming, taskTiming } from '../../services/taskTiming';
import { blockSpan, dropTask, freeSpans, nearestStart, placementsByTask, placeTask, type Span } from './placeTask';
import { saveTaskWithPlannerLink } from '../../services/googleTaskData';
import { savePlan } from './savePlan';
import type { PlannerSaveOptions } from './usePlannerBlocks';

type Google = Pick<GoogleSyncStatus, 'tasks' | 'calendarAccountId'>;

const DAY_START = 8 * 60;
const DAY_END = 24 * 60 - 1;

const isOwn = (block: ScheduleBlock, task: TaskItem) => blockMirrorsTask(block) &&
  (block.taskId === task.id || (!block.taskId && task.source === 'calendar' && block.id === task.sourceId));

function save(data: ControlAppData, date: string, blocks: ScheduleBlock[], google: Google, options: PlannerSaveOptions): ControlAppData {
  const plan = data.plans[date];
  return savePlan(data, date, {
    date, goals: plan?.goals ?? [], timeWindows: plan?.timeWindows ?? [], blocks, isApproved: true, updatedAt: new Date().toISOString(),
  }, { ...options, baseBlocks: plan?.blocks ?? [] }, google);
}

const busyOn = (data: ControlAppData, date: string): Span[] =>
  (data.plans[date]?.blocks ?? []).filter(block => !block.allDay).map(blockSpan);

/** The next five minutes, or eight in the morning on a day that has not come yet. */
export function planFrom(nowMinutes?: number): number {
  return nowMinutes === undefined ? DAY_START : Math.max(DAY_START, Math.ceil((nowMinutes + 1) / 5) * 5);
}

/**
 * Give a task the first free time on a day. Blocks left on earlier days come
 * along. Undefined when there is no room.
 */
export function findTime(data: ControlAppData, taskId: string, date: string, from: number, google: Google): ControlAppData | undefined {
  const task = data.tasks.find(item => item.id === taskId);
  if (!task || task.completed) return undefined;
  const timing = taskTiming(task, data.modes);
  const missed = Object.values(data.plans).flatMap(plan => plan.blocks)
    .filter(block => block.date < date && block.status !== 'completed' && isOwn(block, task) &&
      (block.cycleIndex == null || block.cycleIndex > (task.cyclesCompleted ?? 0)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  let next = data;
  let wanted = from;
  for (const block of missed) {
    // An all-day block has no length of its own, so it takes the task's.
    const timed = block.allDay ? fitBlockToTiming({ ...block, allDay: undefined, startTime: '00:00', googleStart: undefined, googleEnd: undefined }, timing) : block;
    if (!timed) break;
    const span = blockSpan(timed);
    const length = span.end - span.start;
    const start = nearestStart(freeSpans(busyOn(next, date), { start: wanted, end: DAY_END }), length, wanted);
    if (start === undefined) break;
    const moved = { ...timed, date, startTime: minutesToHHMM(start), endTime: minutesToHHMM(start + length) };
    next = save(next, date, [...(next.plans[date]?.blocks ?? []), moved], google, { movedFrom: { date: block.date, blockId: block.id }, editedBlock: block });
    wanted = start + length + (block.cycleIndex == null ? 0 : timing.rest);
  }
  if (missed.length && next === data) return undefined;
  const current = next.tasks.find(item => item.id === taskId)!;
  const blocks = placeTask(current, {
    date, modes: next.modes, placements: placementsByTask(Object.values(next.plans).flatMap(plan => plan.blocks)),
    busy: busyOn(next, date), within: { start: Math.min(wanted, DAY_END), end: DAY_END },
  });
  if (blocks.length) next = save(next, date, [...(next.plans[date]?.blocks ?? []), ...blocks], google, { expectedTask: current, placingCycles: true });
  if (next === data) return undefined;
  // A task that was partly done on an earlier day would still count as late.
  const planned = next.tasks.find(item => item.id === taskId)!;
  const first = openBlocksOf(next, planned).filter(block => block.date >= date && !block.allDay)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))[0];
  if (!first || (planned.scheduledDate && planned.scheduledDate >= date)) return next;
  return { ...next, tasks: next.tasks.map(item => item === planned ? { ...item, scheduledDate: first.date, scheduledTime: first.startTime } : item) };
}

/** Put a new task exactly at the time that was typed with it. */
export function placeAt(data: ControlAppData, taskId: string, date: string, start: number, google: Google): ControlAppData {
  const task = data.tasks.find(item => item.id === taskId);
  const { blocks, moved } = task ? dropTask(task, date, start, data.plans, data.modes) : { blocks: [], moved: undefined };
  return task && blocks.length && !moved
    ? save(data, date, [...(data.plans[date]?.blocks ?? []), ...blocks], google, { expectedTask: task, placingCycles: true }) : data;
}

/** The blocks of a task that are still ahead of it. */
export const openBlocksOf = (data: Pick<ControlAppData, 'plans'>, task: TaskItem): ScheduleBlock[] =>
  Object.values(data.plans).flatMap(plan => plan.blocks).filter(block => block.status !== 'completed' && isOwn(block, task));

/** Take a task off the calendar. The task itself stays. */
export function takeOffCalendar(data: ControlAppData, taskId: string, google: Google): ControlAppData {
  const task = data.tasks.find(item => item.id === taskId);
  if (!task) return data;
  // Deleting the block that made this task would delete the task too, so its link is cleared instead.
  let next = data;
  if (task.source !== 'calendar') {
    for (const block of openBlocksOf(data, task)) {
      next = save(next, block.date, next.plans[block.date].blocks.filter(item => item.id !== block.id), google, { deletedTaskBlock: block });
    }
  }
  const current = next.tasks.find(item => item.id === taskId)!;
  // Google keeps the day of a planned task. Without a block there is only the day left to clear.
  const keepDay = !!task.googleTask && next !== data;
  if (keepDay || (!current.scheduledDate && !current.scheduledTime)) return next;
  return saveTaskWithPlannerLink(next, { ...current, scheduledDate: undefined, scheduledTime: undefined }, google.calendarAccountId);
}

/** Give a task a day and maybe a time, typed by hand. */
export function scheduleTask(data: ControlAppData, taskId: string, date: string, time: string | undefined, google: Google): ControlAppData {
  const task = data.tasks.find(item => item.id === taskId);
  if (!task) return data;
  if (time && !openBlocksOf(data, task).length) return placeAt(data, taskId, date, hhmmToMinutes(time), google);
  return saveTaskWithPlannerLink(data, { ...task, scheduledDate: date, scheduledTime: time }, google.calendarAccountId);
}
