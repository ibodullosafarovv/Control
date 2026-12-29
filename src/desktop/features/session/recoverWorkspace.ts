import type { ActiveSessionState, ControlAppData } from '../../types';
import { sleepGapMs } from '../../services/sessionFlow';
import { isWorthSaving, recordSession, unfinishedSession } from '../../services/sessionRecord';

/** Time with Control closed is a pause, exactly like time with the computer asleep. */
function withoutClosedTime(active: ActiveSessionState, now: number): ActiveSessionState {
  const { lastActiveAt, scheduledEndAt } = active;
  if (active.isPaused || !lastActiveAt || active.phaseStartTime <= 0 ||
      (active.phase !== 'work' && active.phase !== 'chill')) return active;
  const until = Math.min(now, scheduledEndAt ?? Infinity);
  const closedMs = sleepGapMs(lastActiveAt, until);
  if (!closedMs) return active;
  // Scheduled sessions still end on time, so they carry on; others wait where the person left off.
  return scheduledEndAt
    ? { ...active, lastActiveAt: until, totalPauseSecondsThisPhase: active.totalPauseSecondsThisPhase + Math.round(closedMs / 1000) }
    : { ...active, isPaused: true, pauseStartedAt: lastActiveAt };
}

export function recoverWorkspace(data: ControlAppData, now: number): ControlAppData {
  const active = data.activeSession;
  if (!active) return data;
  const effectiveNow = active.isPaused && active.pauseStartedAt ? active.pauseStartedAt : now;
  const elapsed = active.phaseStartTime <= 0
    ? 0
    : Math.floor((effectiveNow - active.phaseStartTime - active.totalPauseSecondsThisPhase * 1000) / 1000);
  if (active.scheduledEndAt || elapsed < active.phaseDurationSeconds) {
    const activeSession = withoutClosedTime(active, now);
    return activeSession === active ? data : { ...data, activeSession };
  }

  const summary = unfinishedSession(active, data.tasks, active.accumulatedWorkSeconds || 0, active.lastActiveAt ?? now);
  if (!isWorthSaving(summary)) return { ...data, activeSession: null };
  return recordSession({ ...data, activeSession: null },
    { ...summary, finishedEarly: true, skipReason: 'app-restarted' }, active.taskDwellSeconds);
}
