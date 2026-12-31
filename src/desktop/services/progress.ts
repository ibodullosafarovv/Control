import { locale } from '../language';
import type { ControlSession, TaskItem } from '../types';
import { startOfWeek } from './timeStyle';

/** Local-calendar YYYY-MM-DD key (wall-clock day, not UTC). */
export function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Focus minutes of a session, exact when its seconds were recorded. */
export function focusMinutes(s: Pick<ControlSession, 'actualWorkMinutes' | 'actualWorkSeconds'>): number {
  return s.actualWorkSeconds !== undefined ? s.actualWorkSeconds / 60 : s.actualWorkMinutes || 0;
}

/** Wall-clock span of a session; a missing or invalid end falls back to its focus length. */
function sessionSpan(s: ControlSession): { start: number; end: number } | null {
  const start = Date.parse(s.startTime);
  if (Number.isNaN(start)) return null;
  const end = s.endTime ? Date.parse(s.endTime) : NaN;
  return { start, end: end > start ? end : start + Math.max(1, focusMinutes(s) * 60000) };
}

function overlapShare(span: { start: number; end: number }, from: number, to: number): number {
  const overlap = Math.min(span.end, to) - Math.max(span.start, from);
  return overlap > 0 ? overlap / (span.end - span.start) : 0;
}

/**
 * Share of a session's focus minutes that falls inside [from, to). Unrounded.
 * Uses the recorded minutes of each day when there are any: a night's pause
 * would otherwise move focus to the wrong day.
 */
function minutesBetween(s: ControlSession, span: { start: number; end: number }, from: number, to: number): number {
  const minutes = focusMinutes(s);
  if (s.daySeconds) {
    let total = 0;
    let inside = 0;
    for (const [key, seconds] of Object.entries(s.daySeconds)) {
      const day = new Date(key + 'T00:00:00');
      const start = Math.max(span.start, day.getTime());
      const end = Math.min(span.end, day.setHours(24, 0, 0, 0));
      if (!(seconds > 0) || !(end > start)) continue;
      total += seconds;
      inside += seconds * overlapShare({ start, end }, from, to);
    }
    if (total > 0) return minutes * inside / total;
  }
  return minutes * overlapShare(span, from, to);
}

/** Unrounded minutes per local day, splitting cross-midnight sessions at midnight. */
function rawMinutesByLocalDay(sessions: ControlSession[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const s of sessions) {
    const span = sessionSpan(s);
    if (!span || focusMinutes(s) <= 0) continue;
    for (let cursor = span.start; cursor < span.end;) {
      const midnight = new Date(cursor);
      midnight.setHours(24, 0, 0, 0);
      const key = localDayKey(new Date(cursor));
      map.set(key, (map.get(key) || 0) + minutesBetween(s, span, cursor, midnight.getTime()));
      cursor = midnight.getTime();
    }
  }
  return map;
}

/** Total controlled minutes per local day, splitting cross-midnight sessions at midnight. */
export function minutesByLocalDay(sessions: ControlSession[]): Map<string, number> {
  const map = rawMinutesByLocalDay(sessions);
  map.forEach((minutes, key) => map.set(key, Math.round(minutes)));
  return map;
}

export function countsTowardStats(session: ControlSession): boolean {
  return session.countTowardStats && (session.status === 'completed' || session.status === 'cancelled');
}

/** Controlled minutes on one local day. */
export function minutesOnDay(sessions: ControlSession[], dayKey: string): number {
  const day = new Date(dayKey + 'T00:00:00');
  if (localDayKey(day) !== dayKey) return 0;
  const start = day.getTime();
  const end = day.setHours(24, 0, 0, 0);
  let minutes = 0;
  for (const session of sessions) {
    if (!(focusMinutes(session) > 0)) continue;
    const span = sessionSpan(session);
    if (span && span.start < end && span.end > start) {
      minutes += minutesBetween(session, span, start, end);
    }
  }
  return Math.round(minutes);
}

/**
 * Consecutive goal-meeting days ending today — with the usual grace rule:
 * when today hasn't met the goal yet, the streak counts through yesterday.
 */
export function computeStreak(
  sessions: ControlSession[],
  goalMinutes: number,
  now: Date = new Date()
): number {
  if (!goalMinutes || goalMinutes <= 0) return 0;
  return streakFromDays(minutesByLocalDay(sessions), goalMinutes, now);
}

export function streakFromDays(byDay: ReadonlyMap<string, number>, goalMinutes: number, now: Date): number {
  if (!(goalMinutes > 0)) return 0;
  const qualifies = (k: string) => (byDay.get(k) || 0) >= goalMinutes;
  const cursor = new Date(now);
  if (!qualifies(localDayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!qualifies(localDayKey(cursor))) return 0;
  }
  let streak = 0;
  while (qualifies(localDayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export interface WeeklyDigest {
  /** First local day of the reviewed week (YYYY-MM-DD). */
  weekStart: string;
  /** The seven days in order. */
  days: { key: string; minutes: number }[];
  /** The days added up. */
  weekMinutes: number;
  /** Previous week up to the same weekday and time as now. */
  prevWeekMinutes: number;
  /** Percent change vs that same span, or null when it was 0. */
  deltaPct: number | null;
  sessionsCount: number;
  tasksCompleted: number;
  activeDays: number;
  /** Average controlled minutes across all 7 days. */
  dailyAvg: number;
  bestDay: { name: string; minutes: number } | null;
  topMode: { name: string; minutes: number } | null;
  /** Every mode with focus time, the longest first. They add up to `weekMinutes`. */
  modes: { id: string; name: string; minutes: number }[];
}

/** The last moment of the week before the one around `now`, to review that whole week. */
export function endOfLastWeek(now: Date): Date {
  return new Date(startOfWeek(now).getTime() - 1);
}

/**
 * Review of the week containing `now`, vs the previous week up to the same
 * weekday and time (a full week would make its first day look bad).
 */
export function computeWeeklyDigest(
  sessions: ControlSession[],
  now: Date = new Date(),
  tasks: TaskItem[] = [],
  dailyMinutes?: ReadonlyMap<string, number>,
): WeeklyDigest {
  const start = startOfWeek(now);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  const prevStart = new Date(start);
  prevStart.setDate(prevStart.getDate() - 7);
  const prevNow = new Date(now);
  prevNow.setDate(prevNow.getDate() - 7);
  const inWeek = (time: number) => time >= start.getTime() && time < end.getTime();

  // Matching a completion to a session must not scan the archive for each task.
  const completed = new Map<string, number>();
  const stamped = new Map<string, string[]>();
  for (const task of tasks) {
    if (!task.completed || !task.completedAt) continue;
    const time = Date.parse(task.completedAt);
    if (!inWeek(time)) continue;
    completed.set(task.id, time);
    if (task.sessionId) {
      const ids = stamped.get(task.sessionId) ?? [];
      ids.push(task.id);
      stamped.set(task.sessionId, ids);
    }
  }

  const weekSessions: ControlSession[] = [];
  const byMode = new Map<string, { id: string; name: string; minutes: number }>();
  let weekRaw = 0;
  let prevRaw = 0;
  let sessionsCount = 0;
  let tasksCompleted = 0;
  for (const session of sessions) {
    const linked = stamped.get(session.id);
    if (linked) for (const id of linked) completed.delete(id);
    const span = sessionSpan(session);
    if (!span || span.end < prevStart.getTime() || span.start >= end.getTime()) continue;
    // A completion at the exact end of a session belongs to it, even at midnight.
    if (span.end >= start.getTime() && session.taskIds) {
      for (const id of session.taskIds) {
        const doneAt = completed.get(id);
        if (doneAt !== undefined && doneAt >= span.start && doneAt <= span.end) completed.delete(id);
      }
    }
    prevRaw += minutesBetween(session, span, prevStart.getTime(), prevNow.getTime());
    if (span.end <= start.getTime()) continue;
    if (!dailyMinutes) weekSessions.push(session);
    const minutes = minutesBetween(session, span, start.getTime(), end.getTime());
    sessionsCount++;
    weekRaw += minutes;
    // By id, so the time of a renamed mode stays together.
    const mode = byMode.get(session.modeId || session.modeName) ?? { id: session.modeId, name: session.modeName || 'Unknown', minutes: 0 };
    mode.minutes += minutes;
    byMode.set(session.modeId || session.modeName, mode);
    if (inWeek(span.end)) tasksCompleted += session.tasksCompleted || 0;
  }
  tasksCompleted += completed.size;
  const byDay = dailyMinutes ?? minutesByLocalDay(weekSessions);
  const days = Array.from({ length: 7 }, (_, index) => {
    const key = localDayKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
    return { key, minutes: byDay.get(key) || 0 };
  });
  const weekMinutes = days.reduce((sum, day) => sum + day.minutes, 0);
  const prevWeekMinutes = Math.round(prevRaw);
  const best = days.reduce((top, day) => day.minutes > top.minutes ? day : top);
  const bestDay = best.minutes > 0
    ? { name: new Date(`${best.key}T00:00:00`).toLocaleDateString(locale(), { weekday: 'long' }), minutes: best.minutes } : null;

  // Rounded along the running total, so the modes always add up to the week.
  let passed = 0;
  const upTo = (raw: number) => weekRaw > 0 ? Math.round(raw / weekRaw * weekMinutes) : 0;
  const modes = [...byMode.values()].sort((a, b) => b.minutes - a.minutes).map(mode => {
    const before = upTo(passed);
    passed += mode.minutes;
    return { ...mode, minutes: upTo(passed) - before };
  }).filter(mode => mode.minutes > 0);
  const topMode = modes.length ? { name: modes[0].name, minutes: modes[0].minutes } : null;

  return {
    weekStart: localDayKey(start),
    days,
    weekMinutes,
    prevWeekMinutes,
    deltaPct:
      prevWeekMinutes > 0
        ? Math.round(((weekMinutes - prevWeekMinutes) / prevWeekMinutes) * 100)
        : null,
    sessionsCount,
    tasksCompleted,
    activeDays: days.filter(day => day.minutes > 0).length,
    dailyAvg: Math.round(weekMinutes / 7),
    bestDay,
    topMode,
    modes,
  };
}

/**
 * Attribute a finished session's minutes to the tasks worked on in it: those
 * completed in it, plus unfinished ones with tracked time, so a task ticked
 * off later keeps its time. Without tracked time the split is even (leftover
 * minutes go to the earliest tasks first).
 * Returns a new task array; no-ops when there is nothing to attribute.
 *
 * B-19: credit goes to completed tasks stamped with this session id OR
 * listed in the summary's taskIds (session tasks finished from the queue
 * view never got a sessionId stamp and previously earned zero minutes).
 *
 * S-16: when dwellSeconds are supplied (per-task work-phase dwell tracked
 * by the timer), minutes split proportionally instead of evenly. Falls
 * back to even split when dwell is missing.
 */
export function allocateSessionMinutes(
  summary: ControlSession,
  tasks: TaskItem[],
  dwellSeconds?: Record<string, number>
): TaskItem[] {
  const shares = sessionTaskMinutes(summary, tasks, dwellSeconds);
  if (!shares.size) return tasks;
  return tasks.map(task => {
    const share = shares.get(task.id);
    return share === undefined ? task : { ...task, controlMinutes: (task.controlMinutes || 0) + share };
  });
}

/** Whole minutes a session gives each task. Empty when there is nothing to attribute. */
export function sessionTaskMinutes(
  summary: ControlSession,
  tasks: TaskItem[],
  dwellSeconds?: Record<string, number>
): Map<string, number> {
  const mins = Math.max(0, Math.round(summary.actualWorkMinutes || 0));
  const shares = new Map<string, number>();
  if (mins === 0) return shares;
  const order = new Map<string, number>();
  summary.taskIds?.forEach((id, index) => {
    if (!order.has(id)) order.set(id, index);
  });
  const dwell = (task: TaskItem) => Math.max(0, dwellSeconds?.[task.id] || 0);
  const targets = tasks.filter(t => t.completed
    ? t.sessionId === summary.id || order.has(t.id)
    : order.has(t.id) && dwell(t) > 0);
  if (!targets.length) {
    // Too short for tracked time to be saved: the first task was the active one.
    const first = summary.taskIds?.map(id => tasks.find(t => t.id === id)).find(Boolean);
    if (!first) return shares;
    targets.push(first);
  }

  const total = dwellSeconds ? targets.reduce((sum, task) => sum + dwell(task), 0) : 0;
  // Stamp-only tasks historically sort first for dwell and last for even splits.
  const unlisted = total > 0 ? -1 : Number.MAX_SAFE_INTEGER;
  const rank = (task: TaskItem) => order.get(task.id) ?? unlisted;
  targets.sort((a, b) => rank(a) - rank(b));

  if (total > 0) {
    let remaining = mins;
    for (const task of targets.slice(0, -1)) {
      const share = Math.floor(mins * dwell(task) / total);
      shares.set(task.id, share);
      remaining -= share;
    }
    shares.set(targets[targets.length - 1].id, Math.max(0, remaining));
  } else {
    const share = Math.floor(mins / targets.length);
    const extra = new Set(targets.slice(0, mins % targets.length).map(t => t.id));
    for (const task of targets) shares.set(task.id, share + (extra.has(task.id) ? 1 : 0));
  }
  return shares;
}
