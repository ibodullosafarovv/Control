import { afterEach, describe, expect, it } from 'vitest';
import {
  allocateSessionMinutes,
  computeStreak,
  computeWeeklyDigest,
  endOfLastWeek,
  localDayKey,
  minutesByLocalDay,
  minutesOnDay,
} from '../src/desktop/services/progress';
import { applyTimeStyle } from '../src/desktop/services/timeStyle';
import type { ControlSession, TaskItem } from '../src/desktop/types';

function session(dayKey: string, mins: number, extra: Partial<ControlSession> = {}): ControlSession {
  return {
    id: `s-${dayKey}-${mins}-${Math.random().toString(36).slice(2, 6)}`,
    modeId: 'mode-deep-work',
    modeName: 'Deep Work',
    modeIcon: 'Brain',
    isChillMode: false,
    startTime: `${dayKey}T10:00:00`,
    endTime: `${dayKey}T11:00:00`,
    plannedWorkMinutes: mins,
    actualWorkMinutes: mins,
    plannedCycles: 1,
    completedCycles: 1,
    status: 'completed',
    countTowardStats: true,
    ...extra,
  } as ControlSession;
}

function task(id: string, extra: Partial<TaskItem> = {}): TaskItem {
  return {
    id,
    title: id,
    completed: false,
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

describe('localDayKey', () => {
  it('formats the wall-clock day', () => {
    expect(localDayKey(new Date(2026, 9, 14, 23, 30))).toBe('2026-10-14');
  });
});

describe('minutesOnDay', () => {
  it('sums minutes for the matching day only', () => {
    const sessions = [session('2026-10-14', 30), session('2026-10-14', 20), session('2026-10-13', 60)];
    expect(minutesOnDay(sessions, '2026-10-14')).toBe(50);
    expect(minutesOnDay(sessions, '2026-10-12')).toBe(0);
  });
});

describe('computeStreak', () => {
  const now = new Date(2026, 9, 14, 18, 0); // Wed Oct 14, local
  const day = (offset: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() - offset);
    return localDayKey(d);
  };

  it('counts consecutive goal-meeting days', () => {
    const sessions = [session(day(0), 130), session(day(1), 120), session(day(2), 200)];
    expect(computeStreak(sessions, 120, now)).toBe(3);
  });

  it('ignores days below the goal', () => {
    const sessions = [session(day(0), 130), session(day(1), 30)];
    expect(computeStreak(sessions, 120, now)).toBe(1);
  });

  it('extends through yesterday when today is unmet', () => {
    const sessions = [session(day(1), 150), session(day(2), 150)];
    expect(computeStreak(sessions, 120, now)).toBe(2);
  });

  it('returns 0 when neither today nor yesterday qualifies', () => {
    const sessions = [session(day(2), 150)];
    expect(computeStreak(sessions, 120, now)).toBe(0);
  });

  it('returns 0 for empty history or non-positive goals', () => {
    expect(computeStreak([], 120, now)).toBe(0);
    expect(computeStreak([session(day(0), 50)], 0, now)).toBe(0);
  });
});

describe('computeWeeklyDigest', () => {
  // Monday Oct 12 2026 .. Sunday Oct 18 2026; now = Wed Oct 14.
  const now = new Date(2026, 9, 14, 12, 0);

  it('buckets the Monday-start week and compares with the previous one', () => {
    const sessions = [
      session('2026-10-12', 60, { modeName: 'Deep Work', tasksCompleted: 2 }),
      session('2026-10-13', 30, { modeId: 'mode-study', modeName: 'Study', tasksCompleted: 1 }),
      session('2026-10-05', 200, { modeName: 'Deep Work' }),
    ];
    const d = computeWeeklyDigest(sessions, now);
    expect(d.weekStart).toBe('2026-10-12');
    expect(d.weekMinutes).toBe(90);
    expect(d.prevWeekMinutes).toBe(200);
    expect(d.deltaPct).toBe(-55);
    expect(d.sessionsCount).toBe(2);
    expect(d.tasksCompleted).toBe(3);
    expect(d.activeDays).toBe(2);
    expect(d.dailyAvg).toBe(13);
    expect(d.bestDay).toEqual({ name: 'Monday', minutes: 60 });
    expect(d.topMode).toEqual({ name: 'Deep Work', minutes: 60 });
  });

  it('returns null delta when the previous week is empty', () => {
    const d = computeWeeklyDigest([session('2026-10-14', 25)], now);
    expect(d.deltaPct).toBeNull();
    expect(d.bestDay?.minutes).toBe(25);
  });

  it('handles an empty week', () => {
    const d = computeWeeklyDigest([], now);
    expect(d.weekMinutes).toBe(0);
    expect(d.bestDay).toBeNull();
    expect(d.topMode).toBeNull();
    expect(d.modes).toEqual([]);
    expect(d.days.map(day => day.minutes)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  describe('weeks', () => {
    afterEach(() => applyTimeStyle({}));
    const sunday = session('2026-10-11', 40);
    const monday = session('2026-10-12', 25);

    it('starts on the chosen day', () => {
      expect(computeWeeklyDigest([sunday, monday], now).weekMinutes).toBe(25);
      applyTimeStyle({ weekStart: 'sunday' });
      const d = computeWeeklyDigest([sunday, monday], now);
      expect(d.weekStart).toBe('2026-10-11');
      expect(d.days.map(day => day.minutes)).toEqual([40, 25, 0, 0, 0, 0, 0]);
    });

    it('shows the whole of last week, also on the first day of a week', () => {
      for (const day of [new Date(2026, 9, 12, 0, 0), new Date(2026, 9, 18, 23, 59)]) {
        const d = computeWeeklyDigest([sunday, monday, session('2026-10-05', 10)], endOfLastWeek(day));
        expect(d.weekStart).toBe('2026-10-05');
        expect(d.weekMinutes).toBe(50);
      }
    });

    it('splits a session that runs past midnight into the next week', () => {
      const night = session('2026-10-11', 60, { startTime: '2026-10-11T23:30:00', endTime: '2026-10-12T00:30:00' });
      expect(computeWeeklyDigest([night], now).days[0].minutes).toBe(30);
      expect(computeWeeklyDigest([night], endOfLastWeek(now)).days[6].minutes).toBe(30);
    });

    it('gives days, modes and the week the same total', () => {
      const sessions = Array.from({ length: 20 }, (_, i) => session(`2026-10-${12 + i % 7}`, 0, {
        modeId: `m${i % 3}`, modeName: `Mode ${i % 3}`, actualWorkSeconds: 1000 + i * 37,
      }));
      const d = computeWeeklyDigest(sessions, now);
      expect(d.modes).toHaveLength(3);
      expect(d.modes.reduce((sum, mode) => sum + mode.minutes, 0)).toBe(d.weekMinutes);
      expect(d.days.reduce((sum, day) => sum + day.minutes, 0)).toBe(d.weekMinutes);
      expect(d.weekMinutes).toBe([...minutesByLocalDay(sessions).values()].reduce((sum, n) => sum + n, 0));
    });
  });
});

describe('allocateSessionMinutes', () => {
  const summary = session('2026-10-14', 100, { id: 'sess-1', tasksCompleted: 2 });

  it('splits minutes evenly across completed session tasks', () => {
    const tasks = [
      task('a', { completed: true, sessionId: 'sess-1', controlMinutes: 10 }),
      task('b', { completed: true, sessionId: 'sess-1' }),
      task('c', { completed: false, sessionId: 'sess-1' }),
      task('d', { completed: true }),
    ];
    const out = allocateSessionMinutes(summary, tasks);
    expect(out.find((t) => t.id === 'a')?.controlMinutes).toBe(60);
    expect(out.find((t) => t.id === 'b')?.controlMinutes).toBe(50);
    expect(out.find((t) => t.id === 'c')?.controlMinutes).toBeUndefined();
    expect(out.find((t) => t.id === 'd')?.controlMinutes).toBeUndefined();
  });

  it('hands leftover minutes to the earliest tasks first', () => {
    const tasks = [
      task('a', { completed: true, sessionId: 'sess-1' }),
      task('b', { completed: true, sessionId: 'sess-1' }),
      task('c', { completed: true, sessionId: 'sess-1' }),
    ];
    const out = allocateSessionMinutes(session('2026-10-14', 100, { id: 'sess-1' }), tasks);
    expect(out.map((t) => t.controlMinutes)).toEqual([34, 33, 33]);
  });

  it('no-ops without minutes or matching tasks', () => {
    const tasks = [task('a', { completed: true, sessionId: 'sess-1' })];
    expect(allocateSessionMinutes(session('2026-10-14', 0, { id: 'sess-1' }), tasks)).toBe(tasks);
    expect(allocateSessionMinutes(session('2026-10-14', 50, { id: 'other' }), tasks)).toBe(tasks);
  });

  it('B-19: credits session tasks completed outside the timer UI', () => {
    const withIds = session('2026-10-14', 60, { id: 'sess-9', taskIds: ['q1', 'q2'] });
    const tasks = [
      task('q1', { completed: true }),
      task('q2', { completed: true }),
      task('unrelated', { completed: true }),
    ];
    const out = allocateSessionMinutes(withIds, tasks);
    expect(out.find((t) => t.id === 'q1')?.controlMinutes).toBe(30);
    expect(out.find((t) => t.id === 'q2')?.controlMinutes).toBe(30);
    expect(out.find((t) => t.id === 'unrelated')?.controlMinutes).toBeUndefined();
  });
});

describe('allocation order for mixed session membership', () => {
  const summary = session('2026-10-14', 5, { id: 'focus', taskIds: ['b', 'a', 'b'] });
  const tasks = ['legacy', 'a', 'b'].map(id => task(id, { completed: true, sessionId: 'focus' }));

  it('uses first occurrence and places stamp-only tasks last for equal shares', () => {
    const result = allocateSessionMinutes({ ...summary, actualWorkMinutes: 4 }, tasks, {});
    expect(result.map(t => t.controlMinutes)).toEqual([1, 1, 2]);
  });

  it('assigns proportional rounding to the last listed target, ahead of stamp-only tasks', () => {
    const result = allocateSessionMinutes(summary, tasks, { legacy: 1, a: 1, b: 1 });
    expect(result.map(t => t.controlMinutes)).toEqual([1, 3, 1]);
    expect(tasks.every(t => t.controlMinutes === undefined)).toBe(true);
  });
});

describe('student-day consistency', () => {
  const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m).toISOString();
  const now = new Date(2026, 9, 12, 9, 0); // Monday 09:00

  it('rounds once after summing overlapping sessions and handles missing end times', () => {
    const sessions = [
      session('', 1, { startTime: at(11, 23), endTime: at(12, 1) }),
      session('', 3, { startTime: at(11, 23), endTime: at(12, 1) }),
      session('', 20, { startTime: at(12, 23, 50), endTime: '' }),
      session('', 60, { startTime: 'invalid' }),
    ];
    const byDay = minutesByLocalDay(sessions);
    for (const [day, minutes] of byDay) expect(minutesOnDay(sessions, day)).toBe(minutes);
    expect(minutesOnDay(sessions, '2026-10-12')).toBe(12);
    expect(computeWeeklyDigest(sessions, now, [], byDay)).toEqual(computeWeeklyDigest(sessions, now));
  });

  it('matches completion timestamps across multiple sessions and keeps unmatched stamps', () => {
    const sessions = [
      session('', 60, { startTime: at(11, 23), endTime: at(12, 0), taskIds: ['boundary'] }),
      session('', 60, { startTime: at(12, 7), endTime: at(12, 8), taskIds: ['repeat'] }),
      session('', 60, { startTime: at(12, 8), endTime: at(12, 9), taskIds: ['repeat'], tasksCompleted: 1 }),
    ];
    const tasks = [
      task('boundary', { completed: true, completedAt: at(12, 0) }),
      task('repeat', { completed: true, completedAt: at(12, 8, 30) }),
      task('other', { completed: true, completedAt: at(12, 8), sessionId: 'missing' }),
    ];
    expect(computeWeeklyDigest(sessions, now, tasks).tasksCompleted).toBe(2);
  });

  it('splits a session across Sunday midnight the same way in the digest and the day total', () => {
    const late = session('2026-10-11', 120, { startTime: at(11, 23), endTime: at(12, 1) });
    const digest = computeWeeklyDigest([late], now);
    expect(digest.weekMinutes).toBe(60);
    expect(digest.weekMinutes).toBe(minutesOnDay([late], '2026-10-12'));
    expect(digest).toMatchObject({ sessionsCount: 1, activeDays: 1 });
  });

  it('compares with the same point last week, not the whole week', () => {
    const sessions = [5, 6, 7, 8, 9, 10, 11, 12]
      .map(day => session('', 60, { startTime: at(day, 7), endTime: at(day, 8) }));
    expect(computeWeeklyDigest(sessions, now)).toMatchObject({ weekMinutes: 60, prevWeekMinutes: 60, deltaPct: 0 });
  });

  it('counts tasks ticked off outside a session once', () => {
    const inSession = session('', 60, {
      id: 's', startTime: at(12, 7), endTime: at(12, 8), taskIds: ['stamped', 'queue'], tasksCompleted: 2,
    });
    const tasks = [
      task('stamped', { completed: true, completedAt: at(12, 7, 30), sessionId: 's' }),
      task('queue', { completed: true, completedAt: at(12, 7, 40) }),
      task('list', { completed: true, completedAt: at(12, 8, 30) }),
      task('last-week', { completed: true, completedAt: at(9, 8) }),
      task('open'),
    ];
    expect(computeWeeklyDigest([inSession], now, tasks).tasksCompleted).toBe(3);
  });

  it('keeps time on unfinished tasks', () => {
    const summary = session('2026-10-12', 30, { taskIds: ['a', 'b', 'c'] });
    const out = allocateSessionMinutes(summary, [task('a'), task('b', { completed: true }), task('c')], { a: 1200, b: 600 });
    expect(out.map(t => t.controlMinutes)).toEqual([20, 10, undefined]);
    expect(allocateSessionMinutes(summary, [task('a'), task('b')])[0].controlMinutes).toBe(30);
  });
});
