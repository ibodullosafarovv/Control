import { blockSpan } from '../features/planner/placeTask';
import { taskForPlannerBlock } from '../features/planner/savePlan';
import type { ActiveSessionState, ControlSession, ScheduleBlock, TaskItem } from '../types';

/** How much of the C is left. Rounded to steps too small to see, so a long session does not redraw every second. */
export function shareLeft(secondsLeft: number, phaseSeconds: number): number {
  if (phaseSeconds <= 0) return 0;
  return Math.ceil(Math.min(1, Math.max(0, secondsLeft / phaseSeconds)) * 1000) / 1000;
}

export type Dash = 'done' | 'now' | 'next';

/** One dash per cycle. Work past the plan adds a dash instead of saying "3 of 2". */
export function cycleDashes(position: number, planned: number, onBreak: boolean): Dash[] {
  return Array.from({ length: Math.max(position, planned) }, (_, index) =>
    index < position - 1 || (onBreak && index === position - 1) ? 'done' : index === position - 1 ? 'now' : 'next');
}

/** The block of the day a session belongs to: the one that started it, or its task's block nearest in time. */
export function blockForSession(blocks: ScheduleBlock[], tasks: TaskItem[], session: Pick<ControlSession, 'startTime' | 'taskIds'>, sourceBlockId?: string): string | null {
  const timed = blocks.filter(block => !block.allDay);
  if (timed.some(block => block.id === sourceBlockId)) return sourceBlockId!;
  const started = new Date(session.startTime);
  const minutes = started.getHours() * 60 + started.getMinutes();
  const away = (block: ScheduleBlock) => {
    const { start, end } = blockSpan(block);
    return Math.max(start - minutes, minutes - end, 0);
  };
  return timed.filter(block => session.taskIds?.includes(taskForPlannerBlock(tasks, block)?.id ?? ''))
    .sort((a, b) => away(a) - away(b))[0]?.id ?? null;
}

/** A session without a mode has the colour tasks without one have. */
export const timerColor = (session: Pick<ActiveSessionState, 'modeId' | 'modeColor'>) => session.modeId ? session.modeColor : '#ff5a1f';

/** What is left of the current phase at a moment, for the finished screen to start from. */
export function shareAt(session: ActiveSessionState, now: number): number {
  const until = session.isPaused && session.pauseStartedAt ? session.pauseStartedAt : now;
  const elapsed = (until - session.phaseStartTime) / 1000 - session.totalPauseSecondsThisPhase;
  return shareLeft(session.phaseDurationSeconds - elapsed, session.phaseDurationSeconds);
}
