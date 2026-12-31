import { language, tr } from '../language';
import { FocusTimerDisplay } from './FocusTimerDisplay';
import { blockingLocked } from '../services/sessionRules';
import { countExtraCycle, workByDay, workedTime } from '../services/sessionRecord';
import React, { useState, useEffect, useCallback } from 'react';
import { 
  Play, Pause, SkipForward, CheckCircle2, Volume2, VolumeX, Shield, ShieldOff, 
  Maximize2, Minimize2, Check, ChevronDown, ChevronUp
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { SessionPhase, ThemeId, ControlSession, UserSettings, TaskItem, ActiveSessionState, StudyMode } from '../types';
import { THEMES } from '../styles/themes';
import { FocusBlockingRules } from './FocusBlockingRules';
import { sound } from '../services/sound';
import { cycleTaskId, scheduledCyclesAtEnd, sleepGapMs, resolveWorkCompletion, isLongBreakCycle, resolveTaskWorkMinutes, resolveTaskBreakMinutes, breakEndMessage, breakStartMessage, cycleLabel, isExtraCycle, leaveLockMessage } from '../services/sessionFlow';

interface ActiveSessionViewProps {
  sessionState: ActiveSessionState;
  allTasks: TaskItem[];
  modes?: StudyMode[];
  onSwitchModeForRemaining?: (modeId: string) => void;
  onUpdateSessionState: (updated: ActiveSessionState) => void;
  onUpdateTask: (task: TaskItem, expected: TaskItem) => boolean;
  /**
   * Called exactly once whenever a work cycle finishes (natural end or
   * skip). `taskId` is the task assigned to that cycle slot, so the app can
   * credit task.cyclesCompleted and mark the planner block for this cycle
   * done — progress survives pauses, cancels and restarts.
   */
  onCycleCompleted?: (taskId: string | null) => void;
  onAddTask: (title: string, modeId?: string) => TaskItem;
  onAddQueueTask?: (title: string) => TaskItem;
  onAddExistingTaskToQueue?: (taskId: string) => void;
  /** Authoritative enforcement state from the main-process coordinator. */
  blockingActive?: boolean;
  blockingError?: string | null;
  /** False while another tab is showing; global shortcuts must not fire. */
  isVisible?: boolean;
  onFinishSession: (sessionSummary: ControlSession) => Promise<boolean>;
  onRetryCompletion?: () => void;
  onCancelSession: () => void;
  onRequestLeave: () => void;
  theme: ThemeId;
  settings: UserSettings;
  onToggleSound: () => void;
  /** Exact focus time so far, so ending from outside this view loses nothing. */
  onWorkSeconds: (sessionId: string, seconds: number) => void;
  /**
   * Incremented by the app when the auto-execution scheduler asks this exact
   * session to end (scheduled end time). Triggers the normal completion path.
   */
  externalFinishSignal?: number;
  externalFinishSessionId?: string | null;
}

export const ActiveSessionView: React.FC<ActiveSessionViewProps> = ({
  sessionState,
  allTasks,
  modes,
  onSwitchModeForRemaining,
  onUpdateSessionState,
  onUpdateTask,
  onCycleCompleted,
  onAddTask,
  onAddQueueTask,
  onAddExistingTaskToQueue,
  blockingActive = false,
  blockingError,
  isVisible = true,
  onFinishSession,
  onRetryCompletion,
  onCancelSession,
  onRequestLeave,
  theme,
  settings,
  onToggleSound,
  onWorkSeconds,
  externalFinishSignal,
  externalFinishSessionId,
}) => {
  const { scheduledEndAt } = sessionState;
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

  const isMuted = settings.soundEnabled === false;
  const [isFullScreen, setIsFullScreen] = useState<boolean>(false);
  const [showTaskList, setShowTaskList] = useState<boolean>(false);
  const [showExistingSelector, setShowExistingSelector] = useState<boolean>(false);
  const [quickTaskInput, setQuickTaskInput] = useState<string>('');

  // Derive current seconds left accurately from timestamps
  const calculateSecondsLeft = useCallback(() => {
    const now = Date.now();
    const effectiveNow = sessionState.isPaused && sessionState.pauseStartedAt ? sessionState.pauseStartedAt : now;
    const elapsed = Math.floor(
      (effectiveNow - sessionState.phaseStartTime - sessionState.totalPauseSecondsThisPhase * 1000) / 1000
    );
    const phaseRemaining = Math.max(0, sessionState.phaseDurationSeconds - Math.max(0, elapsed));
    return scheduledEndAt
      ? Math.min(phaseRemaining, Math.max(0, Math.ceil((scheduledEndAt - now) / 1000)))
      : phaseRemaining;
  }, [sessionState, scheduledEndAt]);

  const [secondsLeft, setSecondsLeft] = useState<number>(calculateSecondsLeft());

  // Re-sync displayed countdown immediately on phase/pause changes
  // (otherwise it shows the old phase's 00:00 until the next 1s tick).
  useEffect(() => {
    setSecondsLeft(calculateSecondsLeft());
  }, [calculateSecondsLeft, sessionState.phase, sessionState.phaseStartTime, sessionState.phaseDurationSeconds, sessionState.isPaused]);

  // Audio helper
  const playSound = useCallback((type: 'work' | 'break' | 'complete' | 'tick') => {
    if (isMuted) return;
    const vol = 0.7;
    if (type === 'work') sound.playChime(vol);
    else if (type === 'break') sound.playBowl(vol);
    else if (type === 'complete') sound.playComplete(vol);
    else if (type === 'tick') sound.playTick(vol * 0.4);
  }, [isMuted]);

  // Tasks in this session. The task itself says whether it is done, so
  // reopening it anywhere brings it back here.
  const sessionTasks = sessionState.taskIds
    .map((id) => allTasks.find((t) => t.id === id))
    .filter((t): t is TaskItem => !!t);

  const completedSessionTasks = sessionTasks.filter((t) => t.completed);
  const remainingSessionTasks = sessionTasks.filter((t) => !t.completed);

  // Current active task: prefer explicit activeTaskId if still remaining, otherwise first remaining
  const currentTask =
    (sessionState.activeTaskId ? remainingSessionTasks.find((t) => t.id === sessionState.activeTaskId) : null) ||
    remainingSessionTasks[0] ||
    null;

  // Backlog tasks (uncompleted tasks from allTasks not currently queued in this session)
  const backlogTasks = allTasks.filter(
    (t) => !t.completed && !sessionState.taskIds.includes(t.id)
  );

  // Blocking is owned by App/main. This view is display-only so unmounting or
  // switching tabs can never disarm the shield.

  const accumulatedWorkSecondsRef = React.useRef<number>(sessionState.accumulatedWorkSeconds || 0);

  // Keep the latest session state in a ref so background syncs never use stale data
  const sessionStateRef = React.useRef(sessionState);
  useEffect(() => {
    sessionStateRef.current = sessionState;
  }, [sessionState]);

  // Cleanup tray & title only when active session completely unmounts
  useEffect(() => {
    return () => {
      if (window.controlAPI?.updateTraySession) {
        window.controlAPI.updateTraySession({
          isActive: false,
          timeRemainingStr: '',
          isPaused: false,
        });
      }
      document.title = tr("Control — Personal Study System");
    };
  }, []);

  // Menu bar tray & title update on tick (without tearing down title on every second!)
  useEffect(() => {
    const m = Math.floor(secondsLeft / 60);
    const s = secondsLeft % 60;
    const timeStr = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

    if (window.controlAPI?.updateTraySession) {
      window.controlAPI.updateTraySession({
        isActive: true,
        timeRemainingStr: timeStr,
        currentTaskTitle: currentTask?.title,
        remainingTasksCount: remainingSessionTasks.length,
        isPaused: sessionState.isPaused,
        modeName: sessionState.modeName,
      });
    }

    document.title = `${sessionState.isPaused ? '⏸ ' : ''}${timeStr} — ${currentTask ? currentTask.title : sessionState.modeName}`;
  }, [secondsLeft, currentTask, remainingSessionTasks.length, sessionState.isPaused, sessionState.modeName]);

  // Complete session summary
  // D1 fix: caller passes the final completed-cycle count so a full run
  // records totalCycles (not totalCycles-1) and finishedEarly=false.
  const completeSession = useCallback(
    (
      status: 'completed' | 'cancelled',
      completedCyclesOverride?: number,
      skippedPhases = sessionState.skippedPhases ?? 0
    ) => {
      // App owns the single declarative stop path.

      const plannedMins = sessionState.isChillMode
        ? sessionState.workDurationMins
        : sessionState.totalCycles * sessionState.workDurationMins;
      // Reopened after its scheduled end, a session still ended on time.
      const endedAt = Math.min(Date.now(), sessionState.scheduledEndAt ?? Infinity);
      const wallSecs = sessionState.startedAt ? Math.max(0, Math.floor((endedAt - Date.parse(sessionState.startedAt)) / 1000)) : accumulatedWorkSecondsRef.current;
      // D1: use override when completing the final work phase; D3: cumulative pause.
      const finalCompletedCycles = completedCyclesOverride ?? sessionState.completedCyclesCount;
      const extraCycles = finalCompletedCycles > sessionState.completedCyclesCount
        ? countExtraCycle(sessionState, allTasks) : sessionState.extraCycles;
      const livePause = sessionState.isPaused && sessionState.pauseStartedAt
        ? Math.max(0, Math.floor((Date.now() - sessionState.pauseStartedAt) / 1000)) : 0;
      const totalPauseAll = (sessionState.totalPauseSecondsAllPhases ?? 0) + sessionState.totalPauseSecondsThisPhase + livePause;

      const summary: ControlSession = {
        id: sessionState.id,
        modeId: sessionState.modeId,
        modeName: sessionState.modeName,
        modeIcon: sessionState.modeIcon,
        isChillMode: sessionState.isChillMode,
        startTime: sessionState.startedAt,
        endTime: new Date(endedAt).toISOString(),
        plannedWorkMinutes: plannedMins,
        ...workedTime(accumulatedWorkSecondsRef.current),
        ...workByDay(sessionState, accumulatedWorkSecondsRef.current, endedAt),
        plannedCycles: sessionState.totalCycles,
        completedCycles: finalCompletedCycles,
        ...(extraCycles ? { extraCycles } : {}),
        status,
        countTowardStats: sessionState.countTowardStats,
        tasksTotal: sessionTasks.length,
        tasksCompleted: completedSessionTasks.length,
        taskTitles: sessionTasks.map((t) => t.title),
        completedTaskTitles: completedSessionTasks.map((t) => t.title),
        // B-19: carry attached task ids so minute attribution also
        // credits session tasks completed outside the timer UI.
        taskIds: sessionTasks.map((t) => t.id),
        wallMinutes: Math.round(wallSecs / 60),
        pauseMinutes: Math.round(totalPauseAll / 60),
        skippedPhases,
        finishedEarly: finalCompletedCycles < sessionState.totalCycles,
      };

      return onFinishSession(summary);
    },
    [sessionState, sessionTasks, completedSessionTasks, onFinishSession, allTasks]
  );

  // ── Overall task progress: "cycle x of z" across sittings ──────────────
  // A resumed task session only holds the REMAINING cycles, so the visible
  // position adds the pre-session offset (snapshot of task.cyclesCompleted).
  const progressTask = sessionTasks.length === 1 ? sessionTasks[0] : null;
  const plannedCycles = progressTask?.cycles && progressTask.cycles > 0 ? progressTask.cycles : undefined;
  const progressOffset = progressTask && plannedCycles ? sessionState.taskCycleOffsets?.[progressTask.id] || 0 : 0;
  const nameCycle = useCallback((cycle: number) => cycleLabel(progressOffset + cycle, plannedCycles ?? sessionState.totalCycles),
    [progressOffset, plannedCycles, sessionState.totalCycles]);
  const onExtraCycle = isExtraCycle(progressTask);
  const currentCycleLabel = nameCycle(sessionState.currentCycle);

  // ── Cycle-boundary leave lock ──────────────────────────────────────────
  // Pausing is always allowed, but a task may not be LEFT mid-cycle: Finish
  // and Exit unlock the moment the current cycle ends (break phase or end
  // of session). Skipping the phase [N] ends the cycle early, so it also
  // unlocks leaving. Scheduled auto-run ends bypass this on purpose.
  const strictness = sessionState.strictness;
  const noEarlyEnd = strictness === 'locked' || strictness === 'strict';
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  useEffect(() => {
    if (!cooldownUntil) return;
    const update = () => setCooldownRemaining(Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);
  const allowEarlyAction = useCallback(() => {
    if (noEarlyEnd) return false;
    if (strictness === 'open') return true;
    if (!cooldownUntil) {
      setCooldownUntil(Date.now() + 15000);
      setCooldownRemaining(15);
      return false;
    }
    if (Date.now() < cooldownUntil) return false;
    setCooldownUntil(null);
    return true;
  }, [noEarlyEnd, strictness, cooldownUntil]);
  const cycleInFlight = !sessionState.isChillMode && sessionState.phase === 'work';
  // Finish, Skip and Exit share one rule. Sessions the Planner started on its
  // own have no strictness and use the guarded cooldown mid-cycle.
  const needsPermission = strictness ? strictness !== 'open' : cycleInFlight;
  const cycleLockReason = needsPermission ? leaveLockMessage({
    onBreak: sessionState.phase === 'short_break' || sessionState.phase === 'long_break',
    paused: sessionState.isPaused, label: currentCycleLabel, locked: noEarlyEnd,
  }) : undefined;
  const [leaveBlockedFlash, setLeaveBlockedFlash] = useState<boolean>(false);
  const leaveFlashTimerRef = React.useRef<number | null>(null);
  React.useEffect(() => () => {
    if (leaveFlashTimerRef.current) window.clearTimeout(leaveFlashTimerRef.current);
  }, []);
  const showLeaveBlocked = useCallback(() => {
    setLeaveBlockedFlash(true);
    if (leaveFlashTimerRef.current) window.clearTimeout(leaveFlashTimerRef.current);
    leaveFlashTimerRef.current = window.setTimeout(() => setLeaveBlockedFlash(false), 3200);
  }, []);
  const attemptLeave = useCallback(() => {
    if (!needsPermission || allowEarlyAction()) onRequestLeave();
    else showLeaveBlocked();
  }, [needsPermission, allowEarlyAction, onRequestLeave, showLeaveBlocked]);
  // Finish-early guard shared by the button, the [F] key and the tray.
  const attemptFinish = useCallback(() => {
    if (needsPermission && !allowEarlyAction()) {
      showLeaveBlocked();
      return;
    }
    if (onRetryCompletion) onRetryCompletion();
    else void completeSession('completed');
  }, [needsPermission, allowEarlyAction, completeSession, onRetryCompletion, showLeaveBlocked]);

  const lastTickRef = React.useRef<number>(Date.now());
  const finishScheduledSession = useCallback(() => {
    if (onRetryCompletion) {
      onRetryCompletion();
      return;
    }
    // Time asleep is a pause: it must not complete the scheduled cycle.
    const asleepMs = sessionState.isPaused ? 0
      : sleepGapMs(lastTickRef.current, Math.min(Date.now(), sessionState.scheduledEndAt ?? Infinity));
    const cycles = scheduledCyclesAtEnd({
      ...sessionState,
      totalPauseSecondsThisPhase: sessionState.totalPauseSecondsThisPhase + asleepMs / 1000,
    });
    void completeSession('completed', cycles);
  }, [completeSession, onRetryCompletion, sessionState]);

  // The scheduler finishes the old block before attempting the next one.
  const finishSignalSeen = React.useRef(0);
  useEffect(() => {
    if (externalFinishSessionId === sessionState.id && (externalFinishSignal || 0) > finishSignalSeen.current) {
      finishSignalSeen.current = externalFinishSignal || 0;
      finishScheduledSession();
    }
  }, [externalFinishSignal, externalFinishSessionId, sessionState.id, finishScheduledSession]);

  // Complete current task without stopping the timer!
  // S-02: when a target count exists and progress is partial, confirm.
  const handleCompleteCurrentTask = useCallback(() => {
    if (!currentTask) return;
    if (currentTask.targetCount != null && (currentTask.doneCount || 0) < currentTask.targetCount) {
      const done = currentTask.doneCount || 0;
      const label = currentTask.targetCountLabel || 'items';
      if (!confirm(language === 'ru' ? `«${currentTask.title}»: выполнено ${done}/${currentTask.targetCount}. Всё равно завершить задачу?` : `"${currentTask.title}": ${done}/${currentTask.targetCount} ${label} done. Mark complete anyway? (Cancel to keep it open and log progress.)`)) {
        const raw = prompt(`How many ${label} have you finished? (0–${currentTask.targetCount})`, String(done));
        if (raw !== null) {
          const n = Math.max(0, Math.min(currentTask.targetCount, parseInt(raw, 10) || 0));
          onUpdateTask({ ...currentTask, doneCount: n }, currentTask);
        }
        return;
      }
    }

    const updatedTask: TaskItem = {
      ...currentTask,
      completed: true,
      completedAt: new Date().toISOString(),
      sessionId: sessionState.id,
    };
    if (!onUpdateTask(updatedTask, currentTask)) return;

    const updatedCompletedIds = Array.from(new Set([...sessionState.completedTaskIds, currentTask.id]));
    const nextRemaining = sessionTasks.filter((t) => t.id !== currentTask.id && !updatedCompletedIds.includes(t.id));
    const nextActiveId = nextRemaining[0]?.id || null;

    onUpdateSessionState({
      ...sessionState,
      completedTaskIds: updatedCompletedIds,
      activeTaskId: nextActiveId,
      accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
    });

    playSound('tick');
  }, [currentTask, sessionState, sessionTasks, onUpdateTask, onUpdateSessionState, playSound]);

  // Persist the phase and skip count together.
  const transitioningRef = React.useRef(false);
  const handlePhaseComplete = useCallback((skipped = false) => {
    if (transitioningRef.current) return;
    transitioningRef.current = true;
    const skippedPhases = (sessionState.skippedPhases ?? 0) + Number(skipped);
    try {
    if (sessionState.isChillMode) {
      playSound('complete');
      confetti({ particleCount: 80, spread: 60, origin: { y: 0.6 } });
      void completeSession('completed', sessionState.totalCycles, skippedPhases);
      return;
    }

    if (sessionState.phase === 'work') {
      // A skipped cycle ends the phase but is not finished work.
      const nextCompletedCycles = sessionState.completedCyclesCount + Number(!skipped);

      // Credit the finished cycle NOW, not at session end: tasks resume
      // across sittings, so a cycle done must survive a later cancel/quit.
      const creditedId = cycleTaskId(sessionState);
      if (!skipped) onCycleCompleted?.(creditedId);

      if (resolveWorkCompletion(sessionState.currentCycle - 1, sessionState.totalCycles) === 'complete') {
        void completeSession('completed', nextCompletedCycles, skippedPhases).then(saved => {
          if (!saved || skipped) return;
          playSound('complete');
          confetti({ particleCount: 120, spread: 80, origin: { y: 0.5 } });
          void window.controlAPI?.sendNotification(
            tr("🎯 Control Session Completed!"),
            onExtraCycle ? language === 'ru' ? `Дополнительный цикл завершён: ${sessionState.modeName}.` : `Great job! You ran an extra cycle of ${sessionState.modeName}.`
              : language === 'ru' ? `Готово циклов: ${nextCompletedCycles} из ${sessionState.totalCycles} · ${sessionState.modeName}.` : `Great job! You completed ${nextCompletedCycles} of ${sessionState.totalCycles} cycles of ${sessionState.modeName}.`
          );
        });
        return;
      }

      const completedTask = creditedId ? allTasks.find((t) => t.id === creditedId) : null;
      const breakMins = resolveTaskBreakMinutes(completedTask, undefined, sessionState.breakDurationMins);
      const breakSecs = isLongBreakCycle(
        sessionState.currentCycle,
        sessionState.totalCycles,
        sessionState.longBreakInterval || 0,
        sessionState.longBreakDurationMins || 0,
        breakMins
      ) * 60;
      const isLong = (sessionState.longBreakInterval || 0) > 0 && (sessionState.longBreakDurationMins || 0) > 0 && (sessionState.currentCycle % (sessionState.longBreakInterval || 1) === 0);
      playSound('break');

      if (window.controlAPI?.sendNotification) {
        window.controlAPI.sendNotification(
          isLong ? tr("☕ Time for a Long Break") : tr("☕ Time for a Break"),
          breakStartMessage({
            skipped, label: nameCycle(sessionState.currentCycle), minutes: Math.round(breakSecs / 60),
            long: isLong, waiting: !settings.autoStartBreaks,
          })
        );
      }

      onUpdateSessionState({
        ...sessionState,
        skippedPhases,
        phase: isLong ? 'long_break' : 'short_break',
        completedCyclesCount: nextCompletedCycles,
        ...(skipped ? {} : { extraCycles: countExtraCycle(sessionState, allTasks) }),
        accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
        phaseStartTime: Date.now(),
        phaseDurationSeconds: breakSecs,
        totalPauseSecondsThisPhase: 0,
        totalPauseSecondsAllPhases: (sessionState.totalPauseSecondsAllPhases ?? 0) + sessionState.totalPauseSecondsThisPhase,
        transitioning: false,
        isPaused: !settings.autoStartBreaks,
        pauseStartedAt: !settings.autoStartBreaks ? Date.now() : null,
      });
    } else {
      const nextCycle = sessionState.currentCycle + 1;
      playSound('work');

      const queuedId = sessionState.taskIds[nextCycle - 1];
      const isQueuedDone = queuedId && allTasks.find((t) => t.id === queuedId)?.completed;
      const nextActiveId = (!isQueuedDone && queuedId)
        ? queuedId
        : (remainingSessionTasks.find((t) => t.id !== queuedId)?.id || sessionState.activeTaskId);
      const nextTask = nextActiveId ? allTasks.find((t) => t.id === nextActiveId) : null;
      const nextWorkMins = resolveTaskWorkMinutes(nextTask, undefined, sessionState.workDurationMins);
      const workSecs = nextWorkMins * 60;

      if (window.controlAPI?.sendNotification) {
        window.controlAPI.sendNotification(
          tr("🎯 Break Ended"),
          breakEndMessage({ label: nameCycle(nextCycle), mode: sessionState.modeName, waiting: !settings.autoStartWork })
        );
      }

      onUpdateSessionState({
        ...sessionState,
        skippedPhases,
        phase: 'work',
        currentCycle: nextCycle,
        activeTaskId: nextActiveId,
        dwellAtCycleStart: { ...sessionState.taskDwellSeconds },
        workDurationMins: nextWorkMins,
        accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
        phaseStartTime: Date.now(),
        phaseDurationSeconds: workSecs,
        totalPauseSecondsThisPhase: 0,
        totalPauseSecondsAllPhases: (sessionState.totalPauseSecondsAllPhases ?? 0) + sessionState.totalPauseSecondsThisPhase,
        transitioning: false,
        isPaused: !settings.autoStartWork,
        pauseStartedAt: !settings.autoStartWork ? Date.now() : null,
      });
    }
    } finally {
      transitioningRef.current = false;
    }
  }, [sessionState, allTasks, nameCycle, onExtraCycle, remainingSessionTasks, settings.autoStartBreaks, settings.autoStartWork, playSound, completeSession, onUpdateSessionState, onCycleCompleted]);
  const handleSkipPhase = useCallback(() => {
    if (needsPermission && !allowEarlyAction()) {
      showLeaveBlocked();
      return;
    }
    handlePhaseComplete(true);
  }, [needsPermission, allowEarlyAction, handlePhaseComplete, showLeaveBlocked]);

  // D5 fix: wall-clock accrual (no tick-count drift) + single atomic persist
  // covering both work counter and dwell. D2: chill accrues like work.
  useEffect(() => { lastTickRef.current = Date.now(); }, [sessionState.phase, sessionState.phaseStartTime, sessionState.isPaused]);
  // Tick interval
  useEffect(() => {
    // Re-renders restart this interval, so it must not reset lastTickRef: a
    // render on wake would hide the sleep from the next tick.
    if (sessionState.isPaused && !scheduledEndAt) return;

    const interval = setInterval(() => {
      const now = Date.now();
      const lastTick = lastTickRef.current;
      const asleepMs = !sessionState.isPaused && sessionState.phase === 'work' ? sleepGapMs(lastTick, now) : 0;
      if (asleepMs && !(scheduledEndAt && now >= scheduledEndAt)) {
        // The computer slept mid-focus. Scheduled sessions must still end on
        // time, so they carry on; others wait paused where the user left off.
        lastTickRef.current = now;
        const latest = sessionStateRef.current;
        onUpdateSessionState({
          ...latest,
          accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
          ...(scheduledEndAt
            ? { totalPauseSecondsThisPhase: latest.totalPauseSecondsThisPhase + Math.round(asleepMs / 1000) }
            : { isPaused: true, pauseStartedAt: lastTick }),
        });
        if (!scheduledEndAt) {
          void window.controlAPI?.sendNotification?.(
            tr("Session paused"), tr("Your computer was asleep, so that time was not counted. Resume when you are ready.")
          );
        }
        return;
      }
      // Late ticks never credit more than the phase (or the schedule) allows.
      const phaseEnd = sessionState.phaseStartTime
        + (sessionState.totalPauseSecondsThisPhase + sessionState.phaseDurationSeconds) * 1000;
      const tickEnd = Math.min(now, phaseEnd, scheduledEndAt ?? Infinity);
      const delta = asleepMs ? 0 : Math.max(0, Math.floor((tickEnd - lastTick) / 1000));
      // A scheduled end still needs the last awake moment to spot the sleep.
      if (!asleepMs) lastTickRef.current = lastTick + delta * 1000;
      const remaining = calculateSecondsLeft();
      setSecondsLeft(remaining);

      if (!sessionState.isPaused && (sessionState.phase === 'work' || sessionState.phase === 'chill') && delta > 0) {
        accumulatedWorkSecondsRef.current += delta;
        onWorkSeconds(sessionState.id, accumulatedWorkSecondsRef.current);

        // Persist the live counter into session state periodically so the
        // accumulated control time survives tab switches / view remounts.
        // 30s is enough for crash recovery; heavier intervals would mean a
        // full data.json rewrite every few seconds (SSD wear + disk storm).
        const latest = sessionStateRef.current;
        const prevPersisted = latest.accumulatedWorkSeconds || 0;
        if (accumulatedWorkSecondsRef.current - prevPersisted >= 30) {
          // Merge dwell atomically to avoid last-writer-wins with a second timer.
          const dwell = { ...(latest.taskDwellSeconds || {}) };
          if (sessionState.phase === 'work' && currentTask) {
            dwell[currentTask.id] = (dwell[currentTask.id] || 0) + (accumulatedWorkSecondsRef.current - prevPersisted);
          }
          onUpdateSessionState({
            ...latest,
            accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
            ...(sessionState.phase === 'work' && currentTask ? { taskDwellSeconds: dwell } : {}),
          });
        } else if (sessionState.phase === 'work' && currentTask) {
          // Dwell flushed on next persist; nothing to write yet.
        }
      }

      if (scheduledEndAt && now >= scheduledEndAt) {
        clearInterval(interval);
        if (!onRetryCompletion) finishScheduledSession();
      } else if (remaining <= 0 && !sessionState.isPaused) {
        const finalWorkPhase = sessionState.phase === 'work' && sessionState.currentCycle >= sessionState.totalCycles;
        if (!scheduledEndAt || !finalWorkPhase) {
          clearInterval(interval);
          handlePhaseComplete();
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [sessionState.isPaused, sessionState.phase, scheduledEndAt, calculateSecondsLeft, handlePhaseComplete, onUpdateSessionState, onWorkSeconds, currentTask, finishScheduledSession, onRetryCompletion, sessionState.id, sessionState.currentCycle, sessionState.totalCycles, sessionState.phaseStartTime, sessionState.phaseDurationSeconds, sessionState.totalPauseSecondsThisPhase]);

  // Dwell is merged atomically in the main tick above (no second timer).

  // Toggle Pause
  const togglePause = useCallback(() => {
    if (sessionState.isPaused) {
      const pauseDuration = sessionState.pauseStartedAt
        ? Math.floor((Date.now() - sessionState.pauseStartedAt) / 1000)
        : 0;
      onUpdateSessionState({
        ...sessionState,
        isPaused: false,
        pauseStartedAt: null,
        accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
        totalPauseSecondsThisPhase: sessionState.totalPauseSecondsThisPhase + pauseDuration,
      });
    } else {
      onUpdateSessionState({
        ...sessionState,
        isPaused: true,
        pauseStartedAt: Date.now(),
        accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
      });
    }
    playSound('tick');
  }, [sessionState, onUpdateSessionState, playSound]);

  // Listen to Tray Actions
  useEffect(() => {
    if (!window.controlAPI?.onTrayAction) return;

    const cleanup = window.controlAPI.onTrayAction((action: string) => {
      if (action === 'togglePause') {
        togglePause();
      } else if (action === 'nextTask') {
        handleCompleteCurrentTask();
      } else if (action === 'endSession') {
        // Cycle-boundary lock applies to the tray too.
        attemptFinish();
      }
    });

    return cleanup;
  }, [togglePause, handleCompleteCurrentTask, attemptFinish]);

  // Keyboard Shortcuts (only while the timer tab is visible; the view stays
  // mounted on other tabs so timer/phase transitions keep running).
  useEffect(() => {
    if (!isVisible) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (['INPUT', 'TEXTAREA'].includes(target?.tagName || '') || target?.isContentEditable) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePause();
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleSkipPhase();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        attemptFinish();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        attemptLeave();
      } else if (e.key.toLowerCase() === 'm') {
        onToggleSound();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePause, handleSkipPhase, attemptFinish, attemptLeave, isVisible, onToggleSound]);

  // Add quick task mid-session
  const handleAddQuickTask = (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTaskInput.trim();
    if (!title) return;
    if (onAddQueueTask) {
      const created = onAddQueueTask(title);
      if (created && created.id) {
        onUpdateSessionState({
          ...sessionState,
          accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
          taskIds: sessionState.taskIds.includes(created.id)
            ? sessionState.taskIds
            : [...sessionState.taskIds, created.id],
          activeTaskId: sessionState.activeTaskId || created.id,
        });
      }
    } else {
      const created = onAddTask(title);
      onUpdateSessionState({
        ...sessionState,
        accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
        taskIds: [...sessionState.taskIds, created.id],
        activeTaskId: sessionState.activeTaskId || created.id,
      });
    }
    setQuickTaskInput('');
  };

  const handleAddExistingTask = (taskId: string) => {
    if (onAddExistingTaskToQueue) {
      onAddExistingTaskToQueue(taskId);
    }
    onUpdateSessionState({
      ...sessionState,
      accumulatedWorkSeconds: accumulatedWorkSecondsRef.current,
      taskIds: sessionState.taskIds.includes(taskId) ? sessionState.taskIds : [...sessionState.taskIds, taskId],
      activeTaskId: sessionState.activeTaskId || taskId,
    });
    setShowExistingSelector(false);
  };

  const progressRatio =
    sessionState.phaseDurationSeconds > 0
      ? (sessionState.phaseDurationSeconds - secondsLeft) / sessionState.phaseDurationSeconds
      : 0;

  const phaseColor = sessionState.phase === 'work'
    ? currentTheme.accent
    : sessionState.phase === 'chill'
    ? currentTheme.danger
    : currentTheme.success;

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullScreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullScreen(false);
    }
  };

  const blockingRequested = settings.blockingEnabled && sessionState.blockingOverride !== false &&
    !sessionState.isChillMode && sessionState.blockingStrategy !== 'none';
  const selfControl = sessionState.blockingStrategy === 'selfcontrol';
  const canAdjustBlocking = settings.blockingEnabled && !sessionState.isChillMode &&
    sessionState.blockingStrategy !== 'none' && !selfControl && !blockingLocked(sessionState);

  const canAdjustDuration = (!strictness || strictness === 'open') && !scheduledEndAt && !(selfControl && (blockingRequested || blockingActive));
  const adjustPhase = (seconds: number) => {
    const duration = sessionState.phaseDurationSeconds + seconds;
    if (!canAdjustDuration || calculateSecondsLeft() + seconds <= 0 || duration > 1440 * 60) return;
    onUpdateSessionState({ ...sessionState, phaseDurationSeconds: duration });
  };

  return (
    <div className="session-workspace relative flex-1 flex flex-col justify-between items-center max-w-5xl mx-auto w-full select-none overflow-y-auto">
      <div className="window-drag-region w-full flex items-center justify-between z-10">
        <div>
          {leaveBlockedFlash && (
            <span
              className="px-3 py-1.5 rounded-full text-[11px] font-bold border animate-pulse"
              role="status"
              style={{
                backgroundColor: 'rgba(244, 63, 94, 0.15)',
                borderColor: 'rgba(244, 63, 94, 0.45)',
                color: '#f43f5e',
              }}
            >
              {cycleLockReason}
            </span>
          )}
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={toggleFullScreen}
            className="p-2 rounded-full liquid-glass cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            title={tr("Toggle Fullscreen")}
            aria-label={isFullScreen ? tr("Exit fullscreen") : tr("Enter fullscreen")}
          >
            {isFullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <div className="session-hero flex flex-col items-center my-auto w-full max-w-2xl text-center z-10">
        {!sessionState.isPaused && sessionState.phase === 'work' && (
          <div className="inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold" style={{ borderColor: currentTheme.border, color: currentTheme.textSecondary, backgroundColor: currentTheme.bgCard }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: phaseColor }} aria-hidden="true" />
            <span>{tr("Focus session")}</span>
          </div>
        )}
        {(sessionState.isPaused || sessionState.phase !== 'work') && <div
          className="control-eyebrow inline-flex items-center gap-2"
          style={{ color: sessionState.isPaused ? currentTheme.textSecondary : phaseColor }}
        >
          <span className="control-session-dot" data-paused={sessionState.isPaused} aria-hidden="true" />
          {sessionState.isPaused
            ? tr("Paused")
            : sessionState.phase === 'chill' || sessionState.isChillMode
            ? tr("Chill mode")
            : tr("Rest break")}
        </div>}

        <div className="control-dial flex w-full flex-col items-center">
          <FocusTimerDisplay
            secondsLeft={secondsLeft}
            progress={progressRatio}
            accent={phaseColor}
            color={sessionState.isPaused ? currentTheme.textSecondary : currentTheme.textPrimary}
          />
          <button
            onClick={onToggleSound}
            className="p-2 rounded-full liquid-glass cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            title={isMuted ? tr("Unmute Cues [M]") : tr("Mute Cues [M]")}
            aria-label={isMuted ? tr("Unmute timer cues") : tr("Mute timer cues")}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>

        <div className={sessionTasks.length === 0 && !showTaskList ? 'w-full max-w-sm' : 'task-target w-full p-5 space-y-3'}>
          {sessionTasks.length > 0 && <>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold" style={{ color: currentTheme.textSecondary }}>
              {sessionState.isChillMode || currentCycleLabel === tr("Cycle 1 of 1") ? tr("Current task") : currentCycleLabel}
            </span>
            <span 
              className="text-[11px] font-mono"
              style={{ color: currentTheme.textMuted }}
            >
              {remainingSessionTasks.length} remaining
            </span>
          </div>

          {currentTask ? (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <span
                className="text-xl font-bold text-left tracking-tight flex-1"
                style={{ color: currentTheme.textPrimary }}
              >
                {currentTask.title}
              </span>

              {/* Complete Task Button */}
              <button
                onClick={handleCompleteCurrentTask}
                className="flex items-center space-x-2 px-4 py-2 ui-radius-control bg-emerald-500/20 border border-emerald-500/40 text-emerald-600 dark:text-emerald-300 text-xs font-bold cursor-pointer shrink-0 shadow-[0_0_15px_rgba(52,211,153,0.2)]"
                title={tr("Mark task done (Timer continues smoothly)")}
              >
                <Check className="w-4 h-4" />
                <span>{tr("Mark Done")}</span>
              </button>
            </div>
          ) : (
            <div className="text-emerald-500 text-sm font-semibold flex items-center justify-center space-x-2 py-1">
              <CheckCircle2 className="w-4 h-4" />
              <span>{tr("All queue tasks done")}</span>
            </div>
          )}
          {currentTask?.targetCount != null && (
            <div className="text-[11px] font-mono" style={{ color: currentTheme.textSecondary }}>
              {tr("Progress:")} {currentTask.doneCount || 0}/{currentTask.targetCount} {currentTask.targetCountLabel || 'items'}
              <button
                className="ml-2 text-sky-500 cursor-pointer control-bare-button"
                onClick={() => {
                  const raw = prompt(`How many ${currentTask.targetCountLabel || 'items'} done? (0–${currentTask.targetCount})`, String(currentTask.doneCount || 0));
                  if (raw !== null) {
                    const n = Math.max(0, Math.min(currentTask.targetCount || 0, parseInt(raw, 10) || 0));
                    onUpdateTask({ ...currentTask, doneCount: n }, currentTask);
                  }
                }}
              >
                {tr("Log progress")}
              </button>
            </div>
          )}
          </>}
          {showTaskList && modes && modes.length > 0 && (
            <div className="text-[11px] font-mono flex items-center gap-2" style={{ color: currentTheme.textSecondary }}>
              <span>{tr("Next cycles")}</span>
              <select
                className="px-2 py-1 ui-radius-control text-xs cursor-pointer"
                value={sessionState.modeId}
                onChange={(e) => onSwitchModeForRemaining?.(e.target.value)}
                title={tr("Switch mode for remaining cycles (current cycle keeps its timer)")}
              >
                {modes.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Expandable Tasks Queue Toggle */}
          <div 
            className="pt-2 border-t flex items-center justify-between text-xs"
            style={{ 
              borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
              color: currentTheme.textSecondary 
            }}
          >
            <span>{sessionTasks.length > 0 && `${completedSessionTasks.length} of ${sessionTasks.length} completed`}</span>
            <button
              onClick={() => setShowTaskList(!showTaskList)}
              className="text-sky-500 flex items-center space-x-1 cursor-pointer control-bare-button"
            >
              <span>{showTaskList ? tr("Hide queue") : sessionTasks.length === 0 ? tr("Add a task") : tr("Queue")}</span>
              {showTaskList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Expandable Task List */}
          {showTaskList && (
            <div className="pt-2 space-y-2 text-left">
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {sessionTasks.map((t) => {
                  const isDone = t.completed;
                  const isCurrent = t.id === currentTask?.id;
                  const cycleIdx = sessionState.taskIds.indexOf(t.id);
                  const cycleTag = cycleIdx !== -1 && cycleIdx < sessionState.totalCycles ? language === 'ru' ? `Цикл ${cycleIdx + 1}` : `Cycle ${cycleIdx + 1}` : tr("Queue");

                  return (
                    <div
                      key={t.id}
                      role="button"
                      tabIndex={isDone ? -1 : 0}
                      aria-disabled={isDone || undefined}
                      aria-pressed={isCurrent}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        event.currentTarget.click();
                      }}
                      onClick={() => {
                        if (!isDone && t.id !== sessionState.activeTaskId) {
                          onUpdateSessionState({ ...sessionState, activeTaskId: t.id });
                        }
                      }}
                      className={`flex items-center justify-between py-1.5 px-3 ui-radius-control text-xs transition-all cursor-pointer ${
                        isDone
                          ? 'line-through opacity-50'
                          : isCurrent
                          ? 'bg-sky-500/15 text-sky-500 font-bold border border-sky-500/30'
                          : 'liquid-glass hover:border-white/20'
                      }`}
                      style={{ color: isDone ? currentTheme.textMuted : currentTheme.textPrimary }}
                      title={!isDone ? tr("Click to make this the active target") : undefined}
                    >
                      <div className="flex items-center space-x-2 flex-1 min-w-0 mr-2">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 ui-radius-control bg-current/10 shrink-0 font-semibold">
                          {cycleTag}
                        </span>
                        <span className="truncate flex-1">{t.title}</span>
                      </div>
                      {isDone && <Check className="w-3.5 h-3.5 text-emerald-500 ml-2 shrink-0" />}
                      {isCurrent && (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-500 uppercase ml-2 shrink-0 font-bold">
                          {tr("ACTIVE")}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Quick Add Form */}
              <form onSubmit={handleAddQuickTask} className="flex items-center space-x-2 pt-2">
                <input
                  type="text"
                  value={quickTaskInput}
                  onChange={(e) => setQuickTaskInput(e.target.value)}
                  placeholder={tr("+ Add extra task to this session...")}
                  className="flex-1 px-3 py-1.5 ui-radius-control liquid-glass-input text-xs outline-none"
                  style={{ color: currentTheme.textPrimary }}
                />
                <button
                  type="submit"
                  disabled={!quickTaskInput.trim()}
                  className="px-3 py-1.5 ui-radius-control text-xs font-semibold disabled:opacity-30 cursor-pointer control-filled-button"
                  style={{
                    backgroundColor: currentTheme.accent,
                    color: currentTheme.accentText,
                  }}
                >
                  {tr("Add")}
                </button>
              </form>

              {/* Add from backlog */}
              {backlogTasks.length > 0 && (
                <div className="pt-2">
                  {!showExistingSelector ? (
                    <button
                      type="button"
                      onClick={() => setShowExistingSelector(true)}
                      className="text-[11px] font-mono text-sky-400 flex items-center space-x-1 cursor-pointer control-bare-button"
                    >
                      <span>{tr("+ Add from backlog (")}{backlogTasks.length} {tr("available)")}</span>
                    </button>
                  ) : (
                    <div className="space-y-1.5 p-2.5 ui-radius-control border border-white/10 bg-black/40">
                      <div className="flex items-center justify-between text-[10px] font-mono mb-1" style={{ color: currentTheme.textMuted }}>
                        <span>{tr("SELECT BACKLOG TASK")}</span>
                        <button
                          type="button"
                          onClick={() => setShowExistingSelector(false)}
                          className="cursor-pointer control-bare-button"
                        >
                          {tr("Cancel")}
                        </button>
                      </div>
                      <div className="max-h-28 overflow-y-auto space-y-1">
                        {backlogTasks.map((bt) => (
                          <button
                            key={bt.id}
                            type="button"
                            onClick={() => handleAddExistingTask(bt.id)}
                            className="w-full text-left px-2 py-1 ui-radius-control text-xs truncate block cursor-pointer"
                          >
                            + {bt.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {(strictness || (cooldownUntil && needsPermission)) && <p role="status">{strictness ? language === 'ru' ? ({ open: 'Свободный режим', guarded: 'С защитой', strict: 'Строгий режим', locked: 'Без выхода' })[strictness] : `${strictness[0].toUpperCase()}${strictness.slice(1)} session` : sessionState.isPaused ? tr("Cycle paused") : tr("Cycle running")}{cooldownUntil ? cooldownRemaining > 0 ? language === 'ru' ? ` · Доступно через ${cooldownRemaining} с` : ` · Early action available in ${cooldownRemaining}s` : tr(" · You can now skip or finish") : ''}</p>}
        {blockingError && <p className="focus-blocking-error" role="status">{blockingError}</p>}
        {onRetryCompletion && (
          <div role="alert" className="focus-blocking-error">
            {tr("Control couldn’t save this session.")}{' '}
            <button type="button" className="control-quiet-button" onClick={onRetryCompletion}>{tr("Retry save")}</button>
          </div>
        )}

      </div>

      {/* 3. Bottom Controls */}
      <div className="session-controls w-full flex flex-col items-center z-10">
        <div className="session-main-controls flex items-center">
          <button
            onClick={togglePause}
            className="flex items-center space-x-2 px-8 py-3 ui-radius-control font-bold text-sm shadow-xl cursor-pointer control-filled-button"
            style={{
              backgroundColor: currentTheme.accent,
              color: currentTheme.accentText,
            }}
          >
            {sessionState.isPaused ? (
              <>
                <Play className="w-4 h-4 fill-current" />
                <span>{tr("Resume")}</span>
              </>
            ) : (
              <>
                <Pause className="w-4 h-4 fill-current" />
                <span>{tr("Pause")}</span>
              </>
            )}
          </button>

          {!sessionState.isChillMode && (
            <button
              onClick={handleSkipPhase}
              disabled={noEarlyEnd}
              className="p-3 ui-radius-control liquid-glass cursor-pointer"
              style={{ color: currentTheme.textSecondary }}
              title={tr("Next Phase [N]")}
            >
              <SkipForward className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={attemptFinish}
            disabled={noEarlyEnd}
            className={`flex items-center space-x-2 px-5 py-3 ui-radius-control liquid-glass border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-bold ${noEarlyEnd ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
            title={cycleLockReason || tr("Finish Session Early [F]")}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{tr("Finish")}</span>
          </button>
        </div>

        <div className="focus-options control-metrics" title={scheduledEndAt ? tr("This session follows the planner’s end time") : undefined}>
          <button type="button" aria-label={tr("Remove 5 minutes from this phase")}
            disabled={!canAdjustDuration || secondsLeft <= 300}
            onClick={() => adjustPhase(-300)}>{tr("−5 min")}</button>
          <button type="button" aria-label={tr("Add 5 minutes to this phase")}
            disabled={!canAdjustDuration || sessionState.phaseDurationSeconds + 300 > 1440 * 60}
            onClick={() => adjustPhase(300)}>{tr("+5 min")}</button>
          <button type="button" disabled={!canAdjustBlocking} aria-pressed={blockingRequested}
            title={selfControl ? tr("SelfControl restrictions run until expiry") : undefined}
            onClick={() => onUpdateSessionState({ ...sessionState, blockingOverride: !blockingRequested })}>
            {blockingActive ? <Shield size={15} /> : <ShieldOff size={15} />}
            {blockingActive ? tr("Blocking active") : blockingRequested ? tr("Blocking inactive") : tr("Blocking off")}
          </button>
        </div>

        <FocusBlockingRules rules={sessionState} active={blockingActive}
          status={blockingError ? tr("Needs attention") : blockingActive ? tr("Active") : blockingRequested ? tr("Inactive") : tr("Off")} />

      </div>
    </div>
  );
};
