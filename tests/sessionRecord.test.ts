import { describe, expect, it } from 'vitest';
import { contracts } from '../services/electron/ipcContracts';
import { decodeStore } from '../services/electron/decodeStore';
import { recoverWorkspace } from '../src/desktop/features/session/recoverWorkspace';
import { searchCommands } from '../src/desktop/services/commandSearch';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { formatClock, formatDay, formatDayTime } from '../src/desktop/services/formatDate';
import { minutesOnDay } from '../src/desktop/services/progress';
import {
  completedInSession, countExtraCycle, extraCyclesByTask, isWorthSaving, newestFirst, recordSession, removeSessions,
  restoreSession, unfinishedSession, workedTime,
} from '../src/desktop/services/sessionRecord';
import { breakEndMessage, breakStartMessage, cycleLabel, isExtraCycle, leaveLockMessage } from '../src/desktop/services/sessionFlow';
import { normalizeData } from '../src/desktop/services/storage';
import type { ActiveSessionState, ControlAppData, ControlSession, TaskItem } from '../src/desktop/types';

const task = (id: string, extra: Partial<TaskItem> = {}): TaskItem =>
  ({ id, title: id, completed: false, order: 0, createdAt: '2026-12-01T00:00:00.000Z', ...extra });
const session = (id: string, extra: Partial<ControlSession> = {}): ControlSession => ({
  id, modeId: 'm', modeName: 'Focus', modeIcon: '', isChillMode: false,
  startTime: '2026-12-01T10:00:00.000Z', endTime: '2026-12-01T11:00:00.000Z',
  plannedWorkMinutes: 60, actualWorkMinutes: 60, plannedCycles: 1, completedCycles: 1,
  status: 'completed', countTowardStats: true, ...extra,
});
const active: ActiveSessionState = {
  id: 'live', modeId: 'm', modeName: 'Focus', modeIcon: '', modeColor: '#fff', isChillMode: false,
  workDurationMins: 25, breakDurationMins: 5, totalCycles: 2, currentCycle: 1, phase: 'work',
  phaseStartTime: 1_000, phaseDurationSeconds: 180, accumulatedWorkSeconds: 121, completedCyclesCount: 0,
  isPaused: false, pauseStartedAt: null, totalPauseSecondsThisPhase: 0, taskIds: ['a'], activeTaskId: 'a',
  completedTaskIds: [], blocklist: [], blockedApps: [], blockingStrategy: 'none', countTowardStats: true,
  startedAt: new Date(1_000).toISOString(),
};
const store = (extra: Partial<ControlAppData> = {}): ControlAppData => ({ ...structuredClone(INITIAL_APP_DATA), ...extra });

describe('session length', () => {
  it('keeps the exact seconds and never rounds a short session up to a minute', () => {
    expect(workedTime(29)).toEqual({ actualWorkSeconds: 29, actualWorkMinutes: 0 });
    expect(workedTime(89.6)).toEqual({ actualWorkSeconds: 90, actualWorkMinutes: 2 });
    expect(workedTime(-5)).toEqual({ actualWorkSeconds: 0, actualWorkMinutes: 0 });
  });

  it('applies one minimum to finished, quit and recovered sessions', () => {
    expect(isWorthSaving({ actualWorkSeconds: 59, completedCycles: 0 })).toBe(false);
    expect(isWorthSaving({ actualWorkSeconds: 60, completedCycles: 0 })).toBe(true);
    expect(isWorthSaving({ actualWorkSeconds: 59, completedCycles: 1 })).toBe(true);
    const at = (seconds: number) => recoverWorkspace(
      store({ activeSession: { ...active, accumulatedWorkSeconds: seconds }, tasks: [task('a')] }), 181_000);
    expect(at(59).sessions).toHaveLength(0);
    expect(at(60).sessions[0]).toMatchObject({ actualWorkSeconds: 60, taskMinutes: { a: 1 } });
    expect(at(60).tasks[0].controlMinutes).toBe(1);
  });

  it('adds seconds up instead of losing them to rounding', () => {
    const day = '2026-12-01';
    const short = (id: string) => session(id, {
      startTime: `${day}T10:00:00`, endTime: `${day}T10:01:20`, ...workedTime(80),
    });
    expect(minutesOnDay([short('1'), short('2'), short('3')], day)).toBe(4);
  });

  it('accepts the new fields and still reads sessions without them', () => {
    const data = store({
      sessions: [session('new', { ...workedTime(95), taskMinutes: { a: 2 }, extraCycles: { a: 1 } }), session('old')],
      activeSession: { ...active, extraCycles: { a: 1 } },
    });
    expect(contracts['control:saveData'].accepts([data])).toBe(true);
    expect(decodeStore(structuredClone(data))?.sessions[0]).toMatchObject({ actualWorkSeconds: 95, taskMinutes: { a: 2 } });
    expect(normalizeData(data).sessions.find(item => item.id === 'old')).toEqual(session('old'));
  });
});

describe('session contributions', () => {
  it('takes back exactly what a deleted session added, and Undo returns it', () => {
    const before = store({ tasks: [task('a', { controlMinutes: 10 }), task('b')] });
    const saved = recordSession(before, session('s', { ...workedTime(3000), taskIds: ['a', 'b'] }), { a: 2400, b: 600 });
    expect(saved.tasks.map(item => item.controlMinutes)).toEqual([50, 10]);
    const deleted = removeSessions(saved, item => item.id === 's');
    expect(deleted.sessions).toHaveLength(0);
    expect(deleted.tasks.map(item => item.controlMinutes)).toEqual([10, 0]);
    const undone = restoreSession(deleted, saved.sessions[0]);
    expect(undone.tasks.map(item => item.controlMinutes)).toEqual([50, 10]);
    expect(restoreSession(undone, saved.sessions[0])).toBe(undone);
  });

  it('leaves tasks alone for sessions from before the split was stored, and never goes below zero', () => {
    const data = store({
      tasks: [task('a', { controlMinutes: 5 })],
      sessions: [session('old', { taskIds: ['a'] }), session('new', { taskMinutes: { a: 9 } })],
    });
    expect(removeSessions(data, item => item.id === 'old').tasks[0].controlMinutes).toBe(5);
    expect(removeSessions(data, () => true).tasks[0].controlMinutes).toBe(0);
  });

  it('gives tasks nothing when the mode does not count toward stats', () => {
    const saved = recordSession(store({ tasks: [task('a')] }), session('s', { countTowardStats: false, taskIds: ['a'] }));
    expect(saved.tasks[0].controlMinutes).toBeUndefined();
    expect(saved.sessions[0].taskMinutes).toBeUndefined();
  });
});

describe('history order', () => {
  const older = session('older', { startTime: '2026-11-30T10:00:00.000Z' });
  const newer = session('newer', { startTime: '2026-12-02T10:00:00.000Z' });
  it('is newest first on save and repairs data saved in the wrong order', () => {
    expect(newestFirst([older, newer]).map(item => item.id)).toEqual(['newer', 'older']);
    expect(recordSession(store({ sessions: [newer, older] }), session('mid')).sessions.map(item => item.id))
      .toEqual(['newer', 'mid', 'older']);
    expect(normalizeData(store({ sessions: [older, newer] })).sessions.map(item => item.id)).toEqual(['newer', 'older']);
  });
});

describe('reopened tasks', () => {
  it('counts what the tasks say now, not what the session remembers', () => {
    const state = { ...active, taskIds: ['a', 'b', 'gone'], completedTaskIds: ['a', 'gone'] };
    expect(completedInSession(state, [task('a'), task('b', { completed: true })])).toBe(2);
    expect(unfinishedSession(state, [task('a'), task('b')], 120, 200_000).tasksCompleted).toBe(1);
  });
});

describe('extra cycles', () => {
  it('names work past the plan as extra', () => {
    expect(cycleLabel(2, 3)).toBe('Cycle 2 of 3');
    expect(cycleLabel(4, 3)).toBe('Extra cycle');
    expect(cycleLabel(5, 3)).toBe('Extra cycle 2');
  });

  it('records only cycles beyond the plan, per task', () => {
    expect(isExtraCycle(task('a'))).toBe(false);
    expect(countExtraCycle(active, [task('a', { cycles: 3, cyclesCompleted: 2 })])).toBeUndefined();
    const full = [task('a', { cycles: 3, cyclesCompleted: 3 })];
    const once = countExtraCycle(active, full);
    expect(once).toEqual({ a: 1 });
    expect(countExtraCycle({ ...active, extraCycles: once }, full)).toEqual({ a: 2 });
    expect(extraCyclesByTask([session('1', { extraCycles: once }), session('2', { extraCycles: once }), session('3')]).get('a')).toBe(2);
  });
});

describe('timer messages', () => {
  it('says the timer is waiting when it does not start by itself', () => {
    const next = { label: 'Cycle 2 of 2', mode: 'Study' };
    expect(breakEndMessage({ ...next, waiting: true })).toMatch(/paused.*Press Resume/);
    expect(breakEndMessage({ ...next, waiting: false })).toBe('Cycle 2 of 2 for Study has started.');
    const rest = { skipped: false, label: 'Cycle 1 of 2', minutes: 5, long: false };
    expect(breakStartMessage({ ...rest, waiting: true })).toBe('Cycle 1 of 2 done. Your 5m break is ready. Press Resume to start it.');
    expect(breakStartMessage({ ...rest, skipped: true, long: true, waiting: false })).toBe('Cycle skipped. Take a 5m long break.');
  });

  it('describes a break, a pause and a running cycle differently', () => {
    const base = { onBreak: false, paused: false, label: 'Cycle 1 of 2', locked: false };
    expect(leaveLockMessage(base)).toMatch(/^Cycle 1 of 2 is still running\./);
    expect(leaveLockMessage({ ...base, paused: true })).toMatch(/is paused\./);
    expect(leaveLockMessage({ ...base, onBreak: true })).toMatch(/^You’re on a break\./);
    expect(leaveLockMessage({ ...base, onBreak: true })).not.toMatch(/running/);
    expect(leaveLockMessage({ ...base, locked: true })).toMatch(/can’t be ended early/);
  });
});

describe('search', () => {
  const items = [
    { title: 'Start Study', category: 'Modes', startsSession: true },
    { title: 'Planner', category: 'Navigation' },
    { title: 'Study chapter 4', category: 'Tasks' },
    { title: 'Start: Study chapter 4', category: 'Tasks', startsSession: true },
  ];
  it('never picks a session start from a partial match', () => {
    const study = searchCommands(items, 'study');
    expect(study.results[study.selected].title).toBe('Study chapter 4');
    expect(searchCommands(items, 'start').selected).toBe(-1);
    expect(searchCommands(items, 'nothing like this')).toEqual({ results: [], selected: -1 });
  });
  it('picks a start only when its full name was typed', () => {
    const exact = searchCommands(items, ' start study ');
    expect(exact.results[exact.selected].title).toBe('Start Study');
  });
});

describe('dates', () => {
  const now = new Date(2026, 11, 28);
  it('uses one style, with the year only when it differs', () => {
    expect(formatDay('2026-12-29', now)).toBe('Tue, Dec 29');
    expect(formatDay('2027-01-04', now)).toBe('Mon, Jan 4, 2027');
    expect(formatClock(new Date(2026, 11, 29, 18, 0))).toBe('6 PM');
    expect(formatDayTime(new Date(2026, 11, 29, 17, 11))).toContain('5:11 PM');
    expect([formatDay('nope'), formatClock('nope'), formatDayTime('nope')]).toEqual(['', '', '']);
  });
});
