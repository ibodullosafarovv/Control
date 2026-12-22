import type { ControlSession, TaskItem } from '../types';

/** Local-calendar YYYY-MM-DD key (wall-clock day, not UTC). */
export function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Total controlled minutes per local day, splitting cross-midnight sessions at midnight. */
export function minutesByLocalDay(sessions: ControlSession[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const s of sessions) {
    if (!s.startTime) continue;
    const mins = s.actualWorkMinutes || 0;
    if (mins <= 0) continue;
    const start = new Date(s.startTime);
    const end = s.endTime ? new Date(s.endTime) : new Date(start.getTime() + mins * 60000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
      const k = localDayKey(start);
      map.set(k, (map.get(k) || 0) + mins);
      continue;
    }
    // Split proportionally across local days at midnight boundaries.
    let cursor = start.getTime();
    const totalMs = Math.max(1, end.getTime() - start.getTime());
    while (cursor < end.getTime()) {
      const d = new Date(cursor);
      const nextMidnight = new Date(d);
      nextMidnight.setHours(24, 0, 0, 0);
      const segEnd = Math.min(end.getTime(), nextMidnight.getTime());
      const share = mins * ((segEnd - cursor) / totalMs);
      const k = localDayKey(d);
      map.set(k, (map.get(k) || 0) + share);
      cursor = segEnd;
    }
  }
  map.forEach((minutes, key) => map.set(key, Math.round(minutes)));
  return map;
}

export function countsTowardStats(session: ControlSession): boolean {
  return session.countTowardStats && (session.status === 'completed' || session.status === 'cancelled');
}

/** Controlled minutes on one local day. */
export function minutesOnDay(sessions: ControlSession[], dayKey: string): number {
  return minutesByLocalDay(sessions).get(dayKey) || 0;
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
  const byDay = minutesByLocalDay(sessions);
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
  /** Local Monday of the reviewed week (YYYY-MM-DD). */
  weekStart: string;
  weekMinutes: number;
  prevWeekMinutes: number;
  /** Percent change vs previous week, or null when last week was 0. */
  deltaPct: number | null;
  sessionsCount: number;
  tasksCompleted: number;
  activeDays: number;
  /** Average controlled minutes across all 7 days. */
  dailyAvg: number;
  bestDay: { name: string; minutes: number } | null;
  topMode: { name: string; minutes: number } | null;
}

function startOfWeekMonday(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  c.setDate(c.getDate() - ((c.getDay() + 6) % 7));
  return c;
}

/** Monday-to-Sunday review of the week containing `now`, vs the week before. */
export function computeWeeklyDigest(
  sessions: ControlSession[],
  now: Date = new Date()
): WeeklyDigest {
  const start = startOfWeekMonday(now);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  const prevStart = new Date(start);
  prevStart.setDate(prevStart.getDate() - 7);
  const byDay = new Map<string, number>();
  const byMode = new Map<string, number>();
  let weekMinutes = 0;
  let prevWeekMinutes = 0;
  let sessionsCount = 0;
  let tasksCompleted = 0;
  for (const session of sessions) {
    if (!session.startTime) continue;
    const date = new Date(session.startTime);
    const time = date.getTime();
    if (!(time >= prevStart.getTime() && time < end.getTime())) continue;
    const minutes = session.actualWorkMinutes || 0;
    if (time < start.getTime()) {
      prevWeekMinutes += minutes;
      continue;
    }
    sessionsCount++;
    tasksCompleted += session.tasksCompleted || 0;
    weekMinutes += minutes;
    const day = localDayKey(date);
    const mode = session.modeName || 'Unknown';
    byDay.set(day, (byDay.get(day) || 0) + minutes);
    byMode.set(mode, (byMode.get(mode) || 0) + minutes);
  }
  let bestDay: WeeklyDigest['bestDay'] = null;
  byDay.forEach((minutes, key) => {
    if (!bestDay || minutes > bestDay.minutes) {
      const [y, m, d] = key.split('-').map(Number);
      bestDay = {
        name: new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' }),
        minutes,
      };
    }
  });

  let topMode: WeeklyDigest['topMode'] = null;
  byMode.forEach((minutes, name) => {
    if (!topMode || minutes > topMode.minutes) topMode = { name, minutes };
  });

  return {
    weekStart: localDayKey(start),
    weekMinutes,
    prevWeekMinutes,
    deltaPct:
      prevWeekMinutes > 0
        ? Math.round(((weekMinutes - prevWeekMinutes) / prevWeekMinutes) * 100)
        : null,
    sessionsCount,
    tasksCompleted,
    activeDays: byDay.size,
    dailyAvg: Math.round(weekMinutes / 7),
    bestDay,
    topMode,
  };
}

/**
 * Attribute a finished session's minutes to the tasks completed in it,
 * split evenly (leftover minutes go to the earliest tasks first).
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
  const mins = Math.max(0, Math.round(summary.actualWorkMinutes || 0));
  if (mins === 0) return tasks;
  const order = new Map<string, number>();
  summary.taskIds?.forEach((id, index) => {
    if (!order.has(id)) order.set(id, index);
  });
  const targets = tasks.filter(t => t.completed && (t.sessionId === summary.id || order.has(t.id)));
  if (!targets.length) return tasks;

  const dwell = (task: TaskItem) => Math.max(0, dwellSeconds?.[task.id] || 0);
  const total = dwellSeconds ? targets.reduce((sum, task) => sum + dwell(task), 0) : 0;
  // Stamp-only tasks historically sort first for dwell and last for even splits.
  const unlisted = total > 0 ? -1 : Number.MAX_SAFE_INTEGER;
  const rank = (task: TaskItem) => order.get(task.id) ?? unlisted;
  targets.sort((a, b) => rank(a) - rank(b));

  const shares = new Map<string, number>();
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
  return tasks.map(task => {
    const share = shares.get(task.id);
    return share === undefined ? task : { ...task, controlMinutes: (task.controlMinutes || 0) + share };
  });
}
