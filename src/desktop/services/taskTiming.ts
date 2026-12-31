import { language } from '../language';
import type { ScheduleBlock, StudyMode, TaskItem } from '../types';
import { hhmmToMinutes, minutesToHHMM } from './calendarGrid';
import { stripDateSuffix } from './taskTitles';
import {
  clampCycles, DEFAULT_BREAK_MINUTES, DEFAULT_CYCLES, resolveTaskBreakMinutes, resolveTaskWorkMinutes, sessionWallMinutes,
} from './sessionFlow';

/** How long a task takes. It is chosen on the task; every other screen reads it from here. */
export interface TaskTiming {
  work: number;
  rest: number;
  cycles: number;
}

type TimedTask = Pick<TaskItem, 'workMinutes' | 'breakMinutes' | 'cycles' | 'modeId'>;
type TimedMode = Pick<StudyMode, 'id' | 'workDuration' | 'breakDuration' | 'cycles'>;

/** Tasks without their own time fall back to their own mode (older modes carry one), then to the defaults. */
export function taskTiming(task: TimedTask, modes: readonly TimedMode[]): TaskTiming {
  const mode = task.modeId ? modes.find(item => item.id === task.modeId) : undefined;
  return {
    work: resolveTaskWorkMinutes(task, undefined, mode?.workDuration),
    rest: resolveTaskBreakMinutes(task, undefined, mode?.breakDuration),
    cycles: clampCycles(task.cycles ?? mode?.cycles, DEFAULT_CYCLES),
  };
}

/** Clock time from the first minute to the last, breaks included. */
export function timingWall({ work, rest, cycles }: TaskTiming): number {
  return sessionWallMinutes(work, rest, cycles);
}

export function formatTiming({ work, cycles }: TaskTiming): string {
  return `${cycles > 1 ? `${cycles} × ` : ''}${work}${language === 'ru' ? ' мин' : ' min'}`;
}

/** A task block carries its task's name, plus which cycle it is. */
export function taskBlockName(title: string, block: Pick<ScheduleBlock, 'cycleIndex' | 'cyclesTotal'>): string {
  const name = stripDateSuffix(title);
  return block.cycleIndex != null && (block.cyclesTotal ?? 1) > 1 ? `${name} · Cycle ${block.cycleIndex}/${block.cyclesTotal}` : name;
}

export function withoutCycleLabel(name: string): string {
  return name.replace(/ · Cycle \d+\/\d+$/, '');
}

/** The time a standalone Planner block gives the task it creates. */
export function timingFromBlock(block: ScheduleBlock): TaskTiming | undefined {
  if (block.allDay) return undefined;
  if ((block.cycles || 1) > 1 && block.workDuration > 0) {
    return { work: block.workDuration, rest: block.breakDuration, cycles: clampCycles(block.cycles) };
  }
  const length = hhmmToMinutes(block.endTime) - hhmmToMinutes(block.startTime);
  return length > 0 ? { work: length, rest: DEFAULT_BREAK_MINUTES, cycles: 1 } : undefined;
}

/** Size a task block from its task. Undefined means it would run past midnight. */
export function fitBlockToTiming(block: ScheduleBlock, timing: TaskTiming): ScheduleBlock | undefined {
  if (block.allDay) return block;
  const oneCycle = block.cycleIndex != null || timing.cycles === 1;
  const end = hhmmToMinutes(block.startTime) + (oneCycle ? timing.work : timingWall(timing));
  if (end > 24 * 60 - 1) return undefined;
  const timer = !!block.modeId && block.timerEnabled !== false;
  return {
    ...block,
    endTime: minutesToHHMM(end),
    workDuration: timer ? timing.work : 0,
    breakDuration: timer && !oneCycle ? timing.rest : 0,
    cycles: timer && !oneCycle ? timing.cycles : 1,
  };
}
