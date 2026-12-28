import type { ControlAppData, ControlSession } from '../../types';
import { allocateSessionMinutes } from '../../services/progress';

export function recoverWorkspace(data: ControlAppData, now: number): ControlAppData {
  const active = data.activeSession;
  if (!active || active.scheduledEndAt) return data;
  const effectiveNow = active.isPaused && active.pauseStartedAt ? active.pauseStartedAt : now;
  const elapsed = active.phaseStartTime <= 0
    ? 0
    : Math.floor((effectiveNow - active.phaseStartTime - active.totalPauseSecondsThisPhase * 1000) / 1000);
  if (elapsed < active.phaseDurationSeconds) return data;

  const workSeconds = active.accumulatedWorkSeconds || 0;
  if (workSeconds < 60) return { ...data, activeSession: null };
  const cancelled: ControlSession = {
    id: active.id,
    modeId: active.modeId,
    modeName: active.modeName,
    modeIcon: active.modeIcon,
    isChillMode: !!active.isChillMode,
    startTime: active.startedAt,
    endTime: new Date(now).toISOString(),
    plannedWorkMinutes: active.totalCycles * active.workDurationMins,
    actualWorkMinutes: Math.max(1, Math.round(workSeconds / 60)),
    plannedCycles: active.totalCycles,
    completedCycles: active.completedCyclesCount || 0,
    status: 'cancelled',
    countTowardStats: active.countTowardStats,
    tasksTotal: active.taskIds.length,
    tasksCompleted: (active.completedTaskIds || []).length,
    taskIds: [...active.taskIds],
    finishedEarly: true,
    skippedPhases: active.skippedPhases ?? 0,
    skipReason: 'app-restarted',
  };
  return {
    ...data,
    activeSession: null,
    sessions: [cancelled, ...data.sessions],
    tasks: cancelled.countTowardStats
      ? allocateSessionMinutes(cancelled, data.tasks, active.taskDwellSeconds)
      : data.tasks,
  };
}
