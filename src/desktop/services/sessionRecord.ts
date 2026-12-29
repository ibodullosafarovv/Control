import type { ActiveSessionState, ControlAppData, ControlSession, TaskItem } from '../types';
import { localDayKey, sessionTaskMinutes } from './progress';
import { cycleTaskId, isExtraCycle } from './sessionFlow';

/** Shorter sessions are noise, unless a planned cycle really finished in them. */
export const MIN_SESSION_SECONDS = 60;

export function isWorthSaving(session: Pick<ControlSession, 'actualWorkSeconds' | 'completedCycles'>): boolean {
  return (session.actualWorkSeconds ?? 0) >= MIN_SESSION_SECONDS || session.completedCycles > 0;
}

export function workedTime(seconds: number): Pick<ControlSession, 'actualWorkSeconds' | 'actualWorkMinutes'> {
  const actualWorkSeconds = Math.max(0, Math.round(seconds));
  return { actualWorkSeconds, actualWorkMinutes: Math.round(actualWorkSeconds / 60) };
}

/** Stamp a saved timer update with the day its new focus time belongs to and when it last ran. */
export function trackProgress(before: ActiveSessionState, after: ActiveSessionState, now: number): ActiveSessionState {
  const at = after.isPaused && after.pauseStartedAt ? after.pauseStartedAt : now;
  const added = (after.accumulatedWorkSeconds || 0) - (before.accumulatedWorkSeconds || 0);
  const day = localDayKey(new Date(at));
  return {
    ...after,
    lastActiveAt: at,
    ...(before.daySeconds ? {
      daySeconds: added > 0 ? { ...before.daySeconds, [day]: (before.daySeconds[day] ?? 0) + added } : before.daySeconds,
    } : {}),
  };
}

/** Focus seconds per day, kept only when a session ends on another day than it began. */
export function workByDay(active: ActiveSessionState, seconds: number, end: number): Pick<ControlSession, 'daySeconds'> {
  const endDay = localDayKey(new Date(end));
  if (!active.daySeconds || localDayKey(new Date(active.startedAt)) === endDay) return {};
  // The last moments since the timer was saved belong to the day it ended.
  const unsaved = seconds - Object.values(active.daySeconds).reduce((sum, value) => sum + value, 0);
  const daySeconds = unsaved > 0
    ? { ...active.daySeconds, [endDay]: (active.daySeconds[endDay] ?? 0) + unsaved } : active.daySeconds;
  return Object.keys(daySeconds).length ? { daySeconds } : {};
}

/** The session's extra cycles once its current cycle finishes. Call before the task is credited. */
export function countExtraCycle(active: ActiveSessionState, tasks: TaskItem[]): Record<string, number> | undefined {
  const id = cycleTaskId(active);
  if (!id || !isExtraCycle(tasks.find(task => task.id === id))) return active.extraCycles;
  return { ...active.extraCycles, [id]: (active.extraCycles?.[id] ?? 0) + 1 };
}

/** A task that still exists speaks for itself, so reopening it counts. */
export function completedInSession(active: ActiveSessionState, tasks: TaskItem[]): number {
  const byId = new Map(tasks.map(task => [task.id, task]));
  return active.taskIds.filter(id => byId.get(id)?.completed ?? active.completedTaskIds.includes(id)).length;
}

/** History entry for a session that ended without finishing (quit, or closed with the app). */
export function unfinishedSession(active: ActiveSessionState, tasks: TaskItem[], seconds: number, now: number): ControlSession {
  const completedCycles = active.completedCyclesCount || 0;
  return {
    id: active.id, modeId: active.modeId, modeName: active.modeName, modeIcon: active.modeIcon,
    isChillMode: !!active.isChillMode,
    startTime: active.startedAt, endTime: new Date(now).toISOString(),
    plannedWorkMinutes: active.totalCycles * active.workDurationMins,
    ...workedTime(seconds),
    ...workByDay(active, seconds, now),
    plannedCycles: active.totalCycles, completedCycles,
    ...(active.extraCycles ? { extraCycles: active.extraCycles } : {}),
    status: 'cancelled', countTowardStats: active.countTowardStats,
    tasksTotal: active.taskIds.length, tasksCompleted: completedInSession(active, tasks),
    taskIds: [...active.taskIds],
    finishedEarly: completedCycles < active.totalCycles,
    skippedPhases: active.skippedPhases ?? 0,
  };
}

export function newestFirst(sessions: ControlSession[]): ControlSession[] {
  const time = (session: ControlSession) => Date.parse(session.startTime) || 0;
  return sessions.every((session, i) => !i || time(sessions[i - 1]) >= time(session))
    ? sessions : [...sessions].sort((a, b) => time(b) - time(a));
}

function addMinutes(tasks: TaskItem[], minutes: Record<string, number> | undefined, sign: 1 | -1): TaskItem[] {
  if (!minutes) return tasks;
  return tasks.map(task => Object.hasOwn(minutes, task.id)
    ? { ...task, controlMinutes: Math.max(0, (task.controlMinutes || 0) + sign * minutes[task.id]) } : task);
}

/** Save a finished session and remember what it gave each task, so deleting it can take that back. */
export function recordSession(data: ControlAppData, summary: ControlSession, dwellSeconds?: Record<string, number>): ControlAppData {
  const shares = summary.countTowardStats ? sessionTaskMinutes(summary, data.tasks, dwellSeconds) : new Map<string, number>();
  const taskMinutes = Object.fromEntries([...shares].filter(([, minutes]) => minutes > 0));
  return {
    ...data,
    sessions: newestFirst([Object.keys(taskMinutes).length ? { ...summary, taskMinutes } : summary, ...data.sessions]),
    tasks: addMinutes(data.tasks, taskMinutes, 1),
  };
}

/** Sessions saved before `taskMinutes` existed leave their tasks unchanged: the split was never stored. */
export function removeSessions(data: ControlAppData, remove: (session: ControlSession) => boolean): ControlAppData {
  const removed = data.sessions.filter(remove);
  if (!removed.length) return data;
  return {
    ...data,
    sessions: data.sessions.filter(session => !removed.includes(session)),
    tasks: removed.reduce((tasks, session) => addMinutes(tasks, session.taskMinutes, -1), data.tasks),
  };
}

export function restoreSession(data: ControlAppData, session: ControlSession): ControlAppData {
  if (data.sessions.some(item => item.id === session.id)) return data;
  return {
    ...data, sessions: newestFirst([session, ...data.sessions]),
    tasks: addMinutes(data.tasks, session.taskMinutes, 1),
  };
}

/** Extra cycles run per task, beyond its plan. Derived from history so it never drifts from it. */
export function extraCyclesByTask(sessions: ControlSession[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const session of sessions) {
    for (const [id, count] of Object.entries(session.extraCycles ?? {})) totals.set(id, (totals.get(id) ?? 0) + count);
  }
  return totals;
}
