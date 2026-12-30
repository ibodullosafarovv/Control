import { hhmmToMinutes, minutesToHHMM } from '../../services/calendarGrid';
import { blockMirrorsTask } from '../../services/scheduleBlockKind';
import { fitBlockToTiming, taskBlockName, taskTiming, timingWall } from '../../services/taskTiming';
import { stripDateSuffix } from '../../services/taskTitles';
import type { DayPlan, ScheduleBlock, StudyMode, TaskItem } from '../../types';
import { getTaskCyclePlan } from './taskCyclePlan';

/** Minutes since midnight. */
export interface Span { start: number; end: number }

interface Placement { indices: number[]; hasFreeBlock: boolean }

const LAST_MINUTE = 24 * 60 - 1;

/** Which cycles of each task already have a time. */
export function placementsByTask(blocks: Iterable<ScheduleBlock>): Map<string, Placement> {
  const placements = new Map<string, Placement>();
  for (const block of blocks) {
    if (!block.taskId || !blockMirrorsTask(block)) continue;
    const placement = placements.get(block.taskId) ?? { indices: [], hasFreeBlock: false };
    if (block.cycleIndex != null) placement.indices.push(block.cycleIndex);
    else placement.hasFreeBlock = true;
    placements.set(block.taskId, placement);
  }
  return placements;
}

export function cyclePlanFor(task: TaskItem, modes: readonly StudyMode[], placements: ReadonlyMap<string, Placement>) {
  const placement = placements.get(task.id);
  return getTaskCyclePlan({ ...task, cycles: taskTiming(task, modes).cycles }, placement?.indices ?? [], placement?.hasFreeBlock);
}

/** An open task that still has work without a time. */
export function needsPlacing(task: TaskItem, modes: readonly StudyMode[], placements: ReadonlyMap<string, Placement>): boolean {
  return !task.completed && task.source !== 'calendar' && cyclePlanFor(task, modes, placements).remaining > 0 &&
    (modes.some(mode => mode.id === task.modeId) || !placements.get(task.id)?.hasFreeBlock);
}

const newBlockId = () => `block-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

/** Planned time without a mode: one block that starts no timer. Undefined when it would run past midnight. */
export function freeTaskBlock(task: TaskItem, modes: readonly StudyMode[], date: string, startTime: string): ScheduleBlock | undefined {
  return fitBlockToTiming({
    id: newBlockId(), date, startTime, endTime: startTime, kind: 'task',
    modeId: '', modeName: stripDateSuffix(task.title), modeIcon: '', modeColor: '',
    workDuration: 0, breakDuration: 0, cycles: 1, status: 'approved', timerEnabled: false,
    taskId: task.id, taskTitle: task.title,
  }, taskTiming(task, modes));
}

/** One cycle of a task under a mode. The block spans exactly the focus time. */
export function cycleTaskBlock(task: TaskItem, mode: StudyMode, cycle: { index: number; total: number },
  work: number, date: string, start: number): ScheduleBlock | undefined {
  if (start + work > LAST_MINUTE) return undefined;
  const numbering = { cycleIndex: cycle.index, cyclesTotal: cycle.total };
  return {
    id: newBlockId(), date, kind: 'task', startTime: minutesToHHMM(start), endTime: minutesToHHMM(start + work),
    modeId: mode.id, modeName: taskBlockName(task.title, numbering), modeIcon: mode.icon || 'Shield', modeColor: mode.color || '#38bdf8',
    workDuration: work, breakDuration: 0, cycles: 1, status: 'approved',
    taskId: task.id, taskTitle: task.title, ...numbering,
  };
}

/** Clock range of a block. One that ends after midnight fills the rest of its day. */
export function blockSpan(block: Pick<ScheduleBlock, 'startTime' | 'endTime'>): Span {
  const start = hhmmToMinutes(block.startTime);
  const end = hhmmToMinutes(block.endTime);
  return { start, end: end < start ? LAST_MINUTE : end };
}

/** Hours worth drawing: 8 to 23, stretched to include anything outside them. */
export function dayWindow(blocks: readonly ScheduleBlock[], now?: number): Span {
  const spans = blocks.filter(block => !block.allDay).map(blockSpan);
  const start = Math.min(8 * 60, ...spans.map(span => span.start), now ?? Infinity);
  const end = Math.max(23 * 60, ...spans.map(span => span.end), now != null && now >= 22 * 60 ? LAST_MINUTE : 0);
  return { start: Math.floor(start / 60) * 60, end: Math.min(LAST_MINUTE, Math.ceil(end / 60) * 60) };
}

export function freeSpans(busy: readonly Span[], within: Span): Span[] {
  const free: Span[] = [];
  let cursor = within.start;
  for (const span of [...busy].sort((a, b) => a.start - b.start)) {
    if (span.end <= cursor) continue;
    if (span.start >= within.end) break;
    if (span.start > cursor) free.push({ start: cursor, end: span.start });
    cursor = span.end;
  }
  if (cursor < within.end) free.push({ start: cursor, end: within.end });
  return free;
}

/** The free start closest to the wanted one. */
export function nearestStart(free: readonly Span[], length: number, wanted: number): number | undefined {
  let best: number | undefined;
  for (const span of free) {
    if (span.end - span.start < length) continue;
    const start = Math.max(span.start, Math.min(wanted, span.end - length));
    if (best === undefined || Math.abs(start - wanted) < Math.abs(best - wanted)) best = start;
  }
  return best;
}

/** One keyboard step earlier or later, jumping over anything in the way. */
export function stepStart(free: readonly Span[], length: number, from: number, step: number): number {
  const room = free.filter(span => span.end - span.start >= length);
  if (step > 0) {
    const span = room.find(item => item.end - length >= from + step);
    return span ? Math.max(span.start, from + step) : room.length ? Math.max(from, room[room.length - 1].end - length) : from;
  }
  const span = room.filter(item => item.start <= from + step).pop();
  return span ? Math.min(span.end - length, from + step) : room.length ? Math.min(from, room[0].start) : from;
}

export interface PlaceOptions {
  date: string;
  modes: readonly StudyMode[];
  placements: ReadonlyMap<string, Placement>;
  busy: readonly Span[];
  within: Span;
  /** Where it was dropped. Without it the first free time is used. */
  wanted?: number;
  /** Start exactly there, even over an event, as a calendar drop does. Later cycles still look for free time. */
  exact?: boolean;
}

/** Give a task free time: one block, or one per remaining cycle with its breaks between them. Leaves out cycles that don't fit. */
export function placeTask(task: TaskItem, { date, modes, placements, busy, within, wanted, exact }: PlaceOptions): ScheduleBlock[] {
  if (!needsPlacing(task, modes, placements)) return [];
  const timing = taskTiming(task, modes);
  const mode = modes.find(item => item.id === task.modeId);
  const free = freeSpans(exact ? [] : busy, within);
  if (!mode) {
    const start = nearestStart(free, timingWall(timing), wanted ?? within.start);
    const block = start === undefined ? undefined : freeTaskBlock(task, modes, date, minutesToHHMM(start));
    return block ? [block] : [];
  }
  const plan = cyclePlanFor(task, modes, placements);
  const placed: ScheduleBlock[] = [];
  let next = wanted ?? within.start;
  for (const index of plan.missingIndices.slice(0, 12)) {
    const room = placed.length ? freeSpans(busy, { start: next, end: within.end }) : free;
    const start = nearestStart(room, timing.work, next);
    const block = start === undefined ? undefined : cycleTaskBlock(task, mode, { index, total: plan.total }, timing.work, date, start);
    if (start === undefined || !block) break;
    placed.push(block);
    next = start + timing.work + timing.rest;
    if (next >= within.end) break;
  }
  return placed;
}

/** What dropping a task on a calendar day does: place what is left of it, or move the one block it already has. */
export function dropTask(task: TaskItem, date: string, wanted: number, plans: Readonly<Record<string, DayPlan>>,
  modes: readonly StudyMode[]): { blocks: ScheduleBlock[]; moved?: ScheduleBlock } {
  if (task.completed) return { blocks: [] };
  const all = Object.values(plans).flatMap(plan => plan.blocks);
  const placements = placementsByTask(all);
  if (needsPlacing(task, modes, placements)) {
    const busy = (plans[date]?.blocks ?? []).filter(block => !block.allDay).map(blockSpan);
    return { blocks: placeTask(task, { date, modes, placements, busy, within: { start: 0, end: LAST_MINUTE }, wanted, exact: true }) };
  }
  const own = all.filter(block => blockMirrorsTask(block) && !block.allDay && block.status !== 'completed' &&
    (block.taskId === task.id || (task.source === 'calendar' && block.id === task.sourceId)));
  if (own.length !== 1) return { blocks: [] };
  const { start, end } = blockSpan(own[0]);
  const from = Math.max(0, Math.min(wanted, LAST_MINUTE - (end - start)));
  return { blocks: [{ ...own[0], date, startTime: minutesToHHMM(from), endTime: minutesToHHMM(from + end - start) }], moved: own[0] };
}
