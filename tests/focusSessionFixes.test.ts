import { describe, expect, it } from 'vitest';
import { contracts } from '../services/electron/ipcContracts';
import { decodeStore } from '../services/electron/decodeStore';
import { finishScheduledPlannerSession } from '../src/desktop/features/planner/savePlan';
import { recoverWorkspace } from '../src/desktop/features/session/recoverWorkspace';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { computeWeeklyDigest, minutesByLocalDay, minutesOnDay } from '../src/desktop/services/progress';
import { cycleTaskId, scheduledCyclesAtEnd } from '../src/desktop/services/sessionFlow';
import { trackProgress, unfinishedSession } from '../src/desktop/services/sessionRecord';
import { hasBlockingRules, NO_MODE } from '../src/desktop/services/sessionRules';
import type { ActiveSessionState, ControlAppData, ControlSession } from '../src/desktop/types';

const at = (text: string) => new Date(text).getTime();
const start = at('2026-12-01T23:30:00');
const active: ActiveSessionState = {
  id: 'live', modeId: 'm', modeName: 'Focus', modeIcon: '', modeColor: '#fff', isChillMode: false,
  workDurationMins: 60, breakDurationMins: 5, totalCycles: 2, currentCycle: 1, phase: 'work',
  phaseStartTime: start, phaseDurationSeconds: 3600, accumulatedWorkSeconds: 0, completedCyclesCount: 0,
  isPaused: false, pauseStartedAt: null, totalPauseSecondsThisPhase: 0, taskIds: ['a', 'b'], activeTaskId: 'a',
  completedTaskIds: [], blocklist: [], blockedApps: [], blockingStrategy: 'none', countTowardStats: true,
  startedAt: new Date(start).toISOString(), daySeconds: {}, lastActiveAt: start,
};
const store = (activeSession: ActiveSessionState): ControlAppData =>
  ({ ...structuredClone(INITIAL_APP_DATA), activeSession });

describe('focus time on the right day', () => {
  it('keeps the evening’s focus on the evening after a night’s pause', () => {
    // 20 minutes before midnight, paused all night, 10 minutes in the morning.
    let live = trackProgress(active, { ...active, accumulatedWorkSeconds: 1200, isPaused: true, pauseStartedAt: at('2026-12-01T23:50:00') }, at('2026-12-02T08:00:00'));
    expect(live.lastActiveAt).toBe(at('2026-12-01T23:50:00'));
    live = trackProgress(live, { ...live, isPaused: false, pauseStartedAt: null }, at('2026-12-02T08:00:00'));
    live = trackProgress(live, { ...live, accumulatedWorkSeconds: 1780 }, at('2026-12-02T08:09:40'));
    const saved = unfinishedSession(live, [], 1800, at('2026-12-02T08:10:00'));
    expect(saved.daySeconds).toEqual({ '2026-12-01': 1200, '2026-12-02': 600 });
    expect(minutesOnDay([saved], '2026-12-01')).toBe(20);
    expect(minutesOnDay([saved], '2026-12-02')).toBe(10);
    expect([...minutesByLocalDay([saved])]).toEqual([['2026-12-01', 20], ['2026-12-02', 10]]);
    expect(computeWeeklyDigest([saved], new Date('2026-12-02T12:00:00')).weekMinutes).toBe(30);
  });

  it('saves nothing extra for a session within one day and still splits old records evenly', () => {
    const live = trackProgress(active, { ...active, accumulatedWorkSeconds: 600 }, at('2026-12-01T23:40:00'));
    expect(unfinishedSession(live, [], 600, at('2026-12-01T23:40:00'))).not.toHaveProperty('daySeconds');
    const old = { ...unfinishedSession(active, [], 3600, at('2026-12-02T00:30:00')), daySeconds: undefined };
    expect(minutesOnDay([old], '2026-12-01')).toBe(30);
  });

  it('is accepted by the store', () => {
    const live = { ...active, daySeconds: { '2026-12-01': 60 }, dwellAtCycleStart: { a: 1 } };
    const session = { ...unfinishedSession(active, [], 3600, at('2026-12-02T00:30:00')), daySeconds: { '2026-12-01': 3600 } };
    const data = { ...store(live), sessions: [session] };
    expect(contracts['control:saveData'].accepts([data])).toBe(true);
    expect(decodeStore(structuredClone(data))).toMatchObject({ activeSession: live, sessions: [session] });
  });
});

describe('time with Control closed', () => {
  const minute = 60_000;

  it('waits, paused, where the person left off', () => {
    const lastActiveAt = start + 10 * minute;
    const recovered = recoverWorkspace(store({ ...active, lastActiveAt }), start + 40 * minute);
    expect(recovered.activeSession).toMatchObject({ isPaused: true, pauseStartedAt: lastActiveAt });
    expect(recoverWorkspace(recovered, start + 50 * minute)).toBe(recovered);
  });

  it('carries on after a quick restart', () => {
    const data = store({ ...active, lastActiveAt: start + 10 * minute });
    expect(recoverWorkspace(data, start + 11 * minute)).toBe(data);
  });

  it('ends an expired session when it last ran, not when Control was reopened', () => {
    const lastActiveAt = start + 20 * minute;
    const [saved] = recoverWorkspace(store({ ...active, accumulatedWorkSeconds: 1200, daySeconds: { '2026-12-01': 1200 }, lastActiveAt }),
      at('2026-12-02T09:00:00')).sessions;
    expect(saved.endTime).toBe(new Date(lastActiveAt).toISOString());
    expect(minutesOnDay([saved], '2026-12-01')).toBe(20);
  });

  it('does not finish a scheduled cycle that ran without Control', () => {
    const scheduledEndAt = start + 60 * minute;
    const planned = { ...active, totalCycles: 1, scheduledEndAt, lastActiveAt: start + 10 * minute };
    expect(scheduledCyclesAtEnd(planned)).toBe(1);
    for (const reopened of [start + 40 * minute, start + 600 * minute]) {
      const recovered = recoverWorkspace(store(planned), reopened).activeSession!;
      expect(recovered.isPaused).toBe(false);
      expect(scheduledCyclesAtEnd(recovered)).toBe(0);
    }
  });
});

describe('the task a cycle counts for', () => {
  it('follows the task that was worked on, not its place in the queue', () => {
    expect(cycleTaskId({ ...active, activeTaskId: 'b', taskDwellSeconds: { b: 1500 } })).toBe('b');
    // Finished a near the end and moved on to b: the cycle was still spent on a.
    expect(cycleTaskId({ ...active, activeTaskId: 'b', taskDwellSeconds: { a: 1400, b: 60 } })).toBe('a');
  });

  it('counts only time from the current cycle', () => {
    const second = { ...active, currentCycle: 2, taskDwellSeconds: { a: 1530, b: 1400 } };
    expect(cycleTaskId({ ...second, activeTaskId: 'b', dwellAtCycleStart: { a: 1500 } })).toBe('b');
    expect(cycleTaskId({ ...second, activeTaskId: 'b' })).toBe('b');
    expect(cycleTaskId({ ...active, activeTaskId: null })).toBe('a');
  });

  it('is used when the Planner ends a session', () => {
    const task = (id: string) => ({ id, title: id, completed: false, order: 0, createdAt: '', cycles: 2 });
    const live = { ...active, activeTaskId: 'b', taskDwellSeconds: { b: 3000 }, scheduledEndAt: start, sourceBlockId: 'x', sourceBlockDate: '2026-12-01' };
    const summary = { endTime: new Date(start).toISOString(), status: 'completed', completedCycles: 1 } as ControlSession;
    const { tasks } = finishScheduledPlannerSession({ ...store(live), tasks: [task('a'), task('b')] }, live, summary);
    expect(tasks.map(item => item.cyclesCompleted ?? 0)).toEqual([0, 1]);
  });
});

it('needs a website before an allowlist counts as a rule', () => {
  const mode = { ...NO_MODE, blockingStrategy: 'dynamic_hosts' as const, websiteRestrictionMode: 'allowlist' as const };
  expect(hasBlockingRules(mode)).toBe(false);
  expect(hasBlockingRules({ ...mode, allowlist: ['example.com'] })).toBe(true);
});
