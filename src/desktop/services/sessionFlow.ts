import { language, tr } from '../language';
import type { ActiveSessionState } from '../types';

/**
 * Control-session phase-transition rules (pure, no React/Electron).
 *
 * Extracted verbatim from ActiveSessionView's work-completion branch so the
 * exact production logic is unit-testable. Behavior contract:
 *  - A finished work phase completes the session when all cycles are done —
 *    notably, a single-cycle mode ends right after its one control block with
 *    NO trailing break timer. Breaks live between scheduled calendar events,
 *    never inside a single-block session.
 *  - Multi-cycle modes are untouched: mid-run work phases still transition
 *    to a break.
 */

/** What a completed work phase turns into. */
export type WorkCompletion = 'complete' | 'break';

/**
 * Decide what follows a finished work phase.
 *
 * Mirrors the production check `completedCyclesCount + 1 >= totalCycles`.
 * Defensive clamps (totalCycles < 1, negative counts) resolve to 'complete'
 * rather than inventing extra cycles.
 */
export function resolveWorkCompletion(
  completedCyclesCount: number,
  totalCycles: number
): WorkCompletion {
  const done = Math.floor(completedCyclesCount) + 1;
  const total = Math.floor(totalCycles);
  if (total < 1) return 'complete';
  return done >= total ? 'complete' : 'break';
}

/** A mode represents exactly one control block (no multi-cycle extension). */
export function isSingleBlockMode(cycles: number | undefined | null, isChillMode?: boolean): boolean {
  if (isChillMode) return false;
  return (cycles ?? 1) <= 1;
}

/** Session timing defaults when neither the task nor a legacy mode supplies it. */
export const DEFAULT_WORK_MINUTES = 25;
export const DEFAULT_BREAK_MINUTES = 5;
export const DEFAULT_CYCLES = 1;

function positiveMinutes(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : parseInt(String(value), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(1440, Math.floor(n)) : undefined;
}

function breakMinutes(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : parseInt(String(value), 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(1440, Math.floor(n)) : undefined;
}

/**
 * Focus length for a task's control block. Precedence:
 * explicit override → task choice → legacy mode value → built-in default.
 */
export function resolveTaskWorkMinutes(
  task: { workMinutes?: number } | null | undefined,
  override?: number,
  legacyModeWorkMinutes?: number
): number {
  return positiveMinutes(override)
    ?? positiveMinutes(task?.workMinutes)
    ?? positiveMinutes(legacyModeWorkMinutes)
    ?? DEFAULT_WORK_MINUTES;
}

/** Break length after a task's control block (0 is a valid "no break"). */
export function resolveTaskBreakMinutes(
  task: { breakMinutes?: number } | null | undefined,
  override?: number,
  legacyModeBreakMinutes?: number
): number {
  return breakMinutes(override)
    ?? breakMinutes(task?.breakMinutes)
    ?? breakMinutes(legacyModeBreakMinutes)
    ?? DEFAULT_BREAK_MINUTES;
}

/** Clamp a user-chosen cycle count into the supported range. */
export function clampCycles(value: unknown, fallback = 1): number {
  const n = typeof value === 'number' ? Math.floor(value) : parseInt(String(value), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(12, Math.max(1, n));
}

/**
 * Honest wall-clock length of a session: control plus the breaks between
 * cycles (never a trailing break after the last cycle).
 */
export function sessionWallMinutes(workMins: number, breakMins: number, cycles: number): number {
  const c = Math.max(1, Math.floor(cycles));
  const w = Math.max(0, workMins);
  const b = Math.max(0, breakMins);
  return c * w + (c > 1 ? (c - 1) * b : 0);
}

/** Wall length honoring long breaks every N cycles (S-04). */
export function sessionWallMinutesFull(
  workMins: number,
  breakMins: number,
  cycles: number,
  longBreakMins = 0,
  longBreakInterval = 0
): number {
  const c = Math.max(1, Math.floor(cycles));
  if (c <= 1) return Math.max(0, workMins);
  let total = c * Math.max(0, workMins);
  for (let i = 1; i < c; i++) {
    total += isLongBreakCycle(i, c, longBreakInterval, longBreakMins, breakMins);
  }
  return total;
}

/** Break length after completed cycle `cycleIdx` (1-based). */
export function isLongBreakCycle(
  cycleIdx: number,
  totalCycles: number,
  longBreakInterval: number,
  longBreakMins: number,
  breakMins: number
): number {
  if (cycleIdx >= totalCycles) return 0; // never trailing
  if (longBreakInterval > 0 && longBreakMins > 0 && cycleIdx % longBreakInterval === 0) {
    return longBreakMins;
  }
  return Math.max(0, breakMins);
}

/** Per-minute question density warning (S-01). Null = fine. */
export function checkQuestionDensity(
  count: number | null | undefined,
  label: string | null | undefined,
  eventMinutes: number
): string | null {
  if (count == null || !Number.isFinite(count) || count <= 0) return null;
  if (!eventMinutes || eventMinutes <= 0) return null;
  const l = (label || 'items').toLowerCase();
  const perMin = count / eventMinutes;
  const limit = l.includes('question') || l.includes('problem') ? 2
    : l.includes('word') || l.includes('card') ? 6
    : l.includes('page') ? 0.5 : 4;
  if (perMin > limit) {
    return `${count} ${label || 'items'} in ${eventMinutes}m (~${perMin.toFixed(1)}/min) looks too dense — consider more time or fewer items.`;
  }
  return null;
}

/**
 * One-click task starts resolve cycles silently (per-task choice wins).
 * Above this wall length the user should consent explicitly instead of
 * discovering a 2-hour session after pressing play.
 */
export const LONG_SESSION_CONFIRM_WALL_MINS = 60;

export interface SessionCycleSource {
  /** Tasks currently in the store (looked up by id). */
  tasks: Array<{ id: string; cycles?: number; cyclesCompleted?: number }>;
  /** Tasks attached to the session being started. */
  taskIds: string[];
  /** Mode fallback for tasks that predate per-task cycles. */
  modeCycles: number;
  /** Explicit per-session override (planner blocks, launcher stepper). Wins. */
  overrideCycles?: number;
}

/**
 * Cycles of `task` still to run: total minus already-completed. Tasks that
 * predate per-task cycles (or never had a count) resolve to 1 — a single
 * honest control block, same as before.
 */
export function remainingTaskCycles(task: { cycles?: number; cyclesCompleted?: number }): number {
  const total = typeof task.cycles === 'number' && Number.isFinite(task.cycles) ? Math.floor(task.cycles) : 0;
  if (total < 1) return 1;
  const done = typeof task.cyclesCompleted === 'number' && Number.isFinite(task.cyclesCompleted)
    ? Math.max(0, Math.floor(task.cyclesCompleted))
    : 0;
  return Math.max(1, total - done);
}

/**
 * Resolve how many control blocks a session runs:
 * explicit override → strongest per-task *remaining* choice among the
 * attached tasks (a task resumed mid-way picks up at its next unfinished
 * cycle instead of replaying the full count) → mode fallback. Tasks that
 * predate per-task cycles don't vote at all. Never below 1.
 */
export function resolveSessionCycles(source: SessionCycleSource): number {
  if (source.overrideCycles !== undefined) return clampCycles(source.overrideCycles, 1);
  let best = 0;
  for (const id of source.taskIds) {
    const task = source.tasks.find((t) => t.id === id);
    if (!task) continue;
    const total = typeof task.cycles === 'number' && Number.isFinite(task.cycles) ? Math.floor(task.cycles) : 0;
    if (total < 1) continue; // legacy task: no per-task cycle choice
    const c = remainingTaskCycles(task);
    if (Number.isFinite(c) && c > best) best = c;
  }
  if (best >= 1) return clampCycles(best, 1);
  return clampCycles(source.modeCycles, 1);
}

/**
 * Nearest whole cycle count that fits a wall duration of `durationMins`
 * (work + the breaks between cycles). Used by the day planner so resizing
 * an event snaps the timer to a whole number of cycles — the event can
 * never claim a length the session will not actually run.
 */
export function fitCyclesToDuration(
  durationMins: number,
  workMins: number,
  breakMins: number
): number {
  const w = Math.max(1, workMins);
  const b = Math.max(0, breakMins);
  const dur = Math.max(0, durationMins);
  return clampCycles(Math.round((dur + b) / (w + b)), 1);
}


/** Credit work that reached its phase boundary by the Planner deadline. */
export function scheduledCyclesAtEnd(session: ActiveSessionState): number {
  const done = session.completedCyclesCount;
  if (!session.scheduledEndAt || session.phase !== 'work' || done >= session.totalCycles) return done;
  const end = session.isPaused && session.pauseStartedAt ? session.pauseStartedAt : session.scheduledEndAt;
  const elapsedMs = end - session.phaseStartTime - session.totalPauseSecondsThisPhase * 1000;
  // The phase is stored in whole seconds. A scheduled start may land between ticks.
  return elapsedMs >= session.phaseDurationSeconds * 1000 - 500 ? done + 1 : done;
}

/** Hidden windows may tick only once a minute; a longer silence means sleep. */
export const SLEEP_GAP_MS = 120_000;

/** Milliseconds between two timer ticks that the computer spent asleep. */
export function sleepGapMs(lastTickAt: number, now: number): number {
  const gap = now - lastTickAt;
  return gap > SLEEP_GAP_MS ? gap : 0;
}

/** Where the timer is in the plan. Work past the plan is named as extra, never "4 of 4". */
export function cycleLabel(position: number, planned: number): string {
  if (language === 'ru') return position <= planned ? `Цикл ${position} из ${planned}` : `Дополнительный цикл ${position - planned}`;
  if (position <= planned) return `Cycle ${position} of ${planned}`;
  return position - planned === 1 ? tr("Extra cycle") : `Extra cycle ${position - planned}`;
}

/** True when the next finished cycle of this task goes beyond its plan. */
export function isExtraCycle(task: { cycles?: number; cyclesCompleted?: number } | null | undefined): boolean {
  return !!task?.cycles && task.cycles > 0 && (task.cyclesCompleted ?? 0) >= task.cycles;
}

export function breakStartMessage(b: { skipped: boolean; label: string; minutes: number; long: boolean; waiting: boolean }): string {
  if (language === 'ru') return `${b.skipped ? 'Цикл пропущен.' : b.label + ' завершён.'} ${b.long ? 'Длинный перерыв' : 'Перерыв'}: ${b.minutes} мин.${b.waiting ? ' Нажмите «Продолжить» для начала.' : ''}`;
  const kind = b.long ? tr("long break") : 'break';
  return `${b.skipped ? tr("Cycle skipped.") : `${b.label} done.`} ${b.waiting
    ? `Your ${b.minutes}m ${kind} is ready. Press Resume to start it.` : `Take a ${b.minutes}m ${kind}.`}`;
}

export function breakEndMessage(b: { label: string; mode: string; waiting: boolean }): string {
  if (language === 'ru') return `${b.waiting ? 'Нажмите «Продолжить» для запуска' : 'Начало'}: ${b.label} · ${b.mode}.`;
  return b.waiting ? `The timer is paused. Press Resume when you’re ready. Next: ${b.label} for ${b.mode}.`
    : `${b.label} for ${b.mode} has started.`;
}

/** Why Finish, Skip or Exit is being held back, matching what the timer is doing right now. */
export function leaveLockMessage(l: { onBreak: boolean; paused: boolean; label: string; locked: boolean }): string {
  if (language === 'ru') {
    const phase = l.onBreak ? 'Перерыв' : `${l.label} ${l.paused ? 'на паузе' : 'ещё идёт'}`;
    return `${phase}. ${l.locked ? 'Досрочное завершение недоступно.' : 'Подождите 15 секунд, чтобы завершить сеанс.'}`;
  }
  const state = l.onBreak ? tr("You’re on a break") : `${l.label} is ${l.paused ? 'paused' : tr("still running")}`;
  if (l.locked) return `${state}. This session can’t be ended early.`;
  return `${state}. You can ${l.onBreak ? tr("skip it or finish") : tr("end it early")} after a 15-second pause to think.`;
}

/** The task a finished cycle counts for: the one worked on longest in it, else the current one. */
export function cycleTaskId(session: Pick<ActiveSessionState,
  'taskIds' | 'activeTaskId' | 'currentCycle' | 'taskDwellSeconds' | 'dwellAtCycleStart'>): string | null {
  let best: string | null = null;
  // Without a starting point, time from earlier cycles can't be told apart.
  if (session.dwellAtCycleStart || session.currentCycle === 1) {
    let most = 0;
    for (const [id, seconds] of Object.entries(session.taskDwellSeconds ?? {})) {
      const gained = seconds - (session.dwellAtCycleStart?.[id] ?? 0);
      if (gained > most || (gained === most && gained > 0 && id === session.activeTaskId)) {
        most = gained;
        best = id;
      }
    }
  }
  return best ?? session.activeTaskId ?? session.taskIds[session.currentCycle - 1] ?? null;
}
