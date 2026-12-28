import type { ControlAppData } from '../../types';
import { isWorthSaving, recordSession, unfinishedSession } from '../../services/sessionRecord';

export function recoverWorkspace(data: ControlAppData, now: number): ControlAppData {
  const active = data.activeSession;
  if (!active || active.scheduledEndAt) return data;
  const effectiveNow = active.isPaused && active.pauseStartedAt ? active.pauseStartedAt : now;
  const elapsed = active.phaseStartTime <= 0
    ? 0
    : Math.floor((effectiveNow - active.phaseStartTime - active.totalPauseSecondsThisPhase * 1000) / 1000);
  if (elapsed < active.phaseDurationSeconds) return data;

  const summary = unfinishedSession(active, data.tasks, active.accumulatedWorkSeconds || 0, now);
  if (!isWorthSaving(summary)) return { ...data, activeSession: null };
  return recordSession({ ...data, activeSession: null },
    { ...summary, finishedEarly: true, skipReason: 'app-restarted' }, active.taskDwellSeconds);
}
