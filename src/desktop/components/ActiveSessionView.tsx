import { language, modeLabel, tr } from '../language';
import { blockingLocked } from '../services/sessionRules';
import { countExtraCycle, workByDay, workedTime } from '../services/sessionRecord';
import React, { useState, useEffect, useCallback } from 'react';
import {
  Play, Pause, SkipForward, CheckCircle2, Volume2, VolumeX, Shield, ShieldOff,
  Maximize2, Minimize2, Check, ListTodo, Minus, MoreHorizontal, Plus, Square
} from 'lucide-react';
import { SessionPhase, ThemeId, ControlSession, UserSettings, TaskItem, ActiveSessionState, StudyMode } from '../types';
import { THEMES } from '../styles/themes';
import { Card, CardRow } from './Card';
import { FocusBlockingRules } from './FocusBlockingRules';
import { Menu, type MenuGroup } from './Menu';
import { TimerBar } from './TimerBar';
import { Rolling, TimerDial } from './TimerDial';
import { TimerStage, type TimerOrigin } from './TimerStage';
import { cycleDashes, shareLeft, timerColor } from '../services/timerView';
import { stripDateSuffix } from '../services/taskTitles';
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
  onAddTask: (title: string) => TaskItem;
  onAddQueueTask?: (title: string) => TaskItem;
  onAddExistingTaskToQueue?: (taskId: string) => void;
  /** Authoritative enforcement state from the main-process coordinator. */
  blockingActive?: boolean;
  blockingError?: string | null;
  /** Fills the window. Otherwise it is the bar under another page, and its shortcuts must not fire. */
  open?: boolean;
  /** What it grows out of when it starts. */
  origin?: TimerOrigin;
  onOpenChange?: (open: boolean) => void;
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
  open = true,
  origin = null,
  onOpenChange,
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

  const isMuted = settings.soundEnabled === false;
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [showDetails, setShowDetails] = useState(false);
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
        progress: 1 - shareLeft(secondsLeft, sessionState.phaseDurationSeconds),
      });
    }

    document.title = `${sessionState.isPaused ? '⏸ ' : ''}${timeStr} — ${currentTask ? currentTask.title : sessionState.modeName}`;
  }, [secondsLeft, currentTask, remainingSessionTasks.length, sessionState.isPaused, sessionState.modeName, sessionState.phaseDurationSeconds]);

  // Complete session summary
  // D1 fix: caller passes the final completed-cycle count so a full run
  // records totalCycles (not totalCycles-1) and finishedEarly=false.
  const completeSession = useCallback(
    (
      status: 'completed' | 'cancelled',
      completedCyclesOverride?: number,
      skippedPhases = sessionState.skippedPhases ?? 0,
      /** Finished in this same moment, so not among the finished ones yet. */
      justDone?: TaskItem
    ) => {
      const doneTasks = sessionTasks.filter((t) => t.completed || t.id === justDone?.id);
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
        tasksCompleted: doneTasks.length,
        taskTitles: sessionTasks.map((t) => t.title),
        completedTaskTitles: doneTasks.map((t) => t.title),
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
    [sessionState, sessionTasks, onFinishSession, allTasks]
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
  const noEarlyEnd = strictness === 'locked';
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
  const attemptFinish = useCallback((justDone?: TaskItem) => {
    if (needsPermission && !allowEarlyAction()) {
      showLeaveBlocked();
      return;
    }
    if (onRetryCompletion) onRetryCompletion();
    else void completeSession('completed', undefined, undefined, justDone);
  }, [needsPermission, allowEarlyAction, completeSession, onRetryCompletion, showLeaveBlocked]);

  const attemptStop = () => {
    if (needsPermission && !allowEarlyAction()) showLeaveBlocked();
    else onCancelSession();
  };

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
  const handleCompleteCurrentTask = useCallback(() => {
    if (!currentTask) return false;
    const updatedTask: TaskItem = {
      ...currentTask,
      completed: true,
      completedAt: new Date().toISOString(),
      sessionId: sessionState.id,
    };
    if (!onUpdateTask(updatedTask, currentTask)) return false;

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
    return true;
  }, [currentTask, sessionState, sessionTasks, onUpdateTask, onUpdateSessionState, playSound]);

  // Finishing the last task ends the session, under the same rules as Finish.
  const finishTask = () => {
    if (!currentTask) attemptFinish();
    else if (handleCompleteCurrentTask() && remainingSessionTasks.length === 1 && !noEarlyEnd) attemptFinish(currentTask);
  };

  // Persist the phase and skip count together.
  const transitioningRef = React.useRef(false);
  const handlePhaseComplete = useCallback((skipped = false) => {
    if (transitioningRef.current) return;
    transitioningRef.current = true;
    const skippedPhases = (sessionState.skippedPhases ?? 0) + Number(skipped);
    try {
    if (sessionState.isChillMode) {
      playSound('complete');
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

  // Keyboard shortcuts work only while the timer fills the window. The view stays
  // mounted as a bar on other pages, so phases keep changing there.
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // A menu or window on top has its own keys. ⌘ and Ctrl belong to the app.
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"], [role="menu"]')) return;
      const target = e.target as HTMLElement | null;
      if (['INPUT', 'TEXTAREA'].includes(target?.tagName || '') || target?.isContentEditable) return;
      // These letters belong to the menu when ⌘ or Ctrl is held.
      if (e.metaKey || e.ctrlKey || e.altKey) return;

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
        // The question it opens closes on Escape too, so this press ends here.
        e.stopPropagation();
        attemptLeave();
      } else if (e.key.toLowerCase() === 'm') {
        onToggleSound();
      }
    };

    // Seen first, while whatever Escape is about to close is still there.
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [togglePause, handleSkipPhase, attemptFinish, attemptLeave, open, onToggleSound]);

  // Add quick task mid-session
  const handleAddQuickTask = () => {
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
  };

  const toggleFullScreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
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

  const onBreak = sessionState.phase === 'short_break' || sessionState.phase === 'long_break';
  const color = onBreak ? currentTheme.success : timerColor(sessionState);
  const share = shareLeft(secondsLeft, sessionState.phaseDurationSeconds);
  const time = `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const phaseName = onBreak ? tr("Break") : sessionState.isChillMode ? tr("Chill mode") : undefined;
  const title = phaseName ?? (currentTask ? stripDateSuffix(currentTask.title) : sessionState.modeId ? modeLabel({ id: sessionState.modeId, name: sessionState.modeName }) : tr("Focus"));
  const dashes = cycleDashes(progressOffset + sessionState.currentCycle, plannedCycles ?? sessionState.totalCycles, onBreak);

  // One line says why something is held back, and when it opens up.
  const waiting = !!cooldownUntil && needsPermission;
  const note = leaveBlockedFlash && cycleLockReason && !(waiting && cooldownRemaining < 12) ? cycleLockReason
    : waiting ? cooldownRemaining > 0
      ? language === 'ru' ? `Доступно через ${cooldownRemaining} с` : `Available in ${cooldownRemaining} s`
      : tr("You can end it now")
    : noEarlyEnd ? tr("Locked until the timer ends") : undefined;

  const menuGroups: MenuGroup[] = [
    { items: [
      ...(sessionState.isChillMode || noEarlyEnd ? [] : [{ label: onBreak ? tr("Skip the break") : tr("Skip this cycle"), hint: 'N', icon: <SkipForward size={14} />, onSelect: handleSkipPhase }]),
      ...(currentTask ? [{ label: tr("Task done, keep going"), icon: <Check size={14} />, onSelect: handleCompleteCurrentTask }] : []),
      ...(currentTask && !noEarlyEnd ? [{ label: tr("Finish early"), hint: 'F', icon: <CheckCircle2 size={14} />, onSelect: () => attemptFinish() }] : []),
    ] },
    { items: canAdjustDuration ? [
      ...(sessionState.phaseDurationSeconds + 300 <= 1440 * 60 ? [{ label: tr("+5 min"), icon: <Plus size={14} />, onSelect: () => adjustPhase(300) }] : []),
      ...(secondsLeft > 300 ? [{ label: tr("−5 min"), icon: <Minus size={14} />, onSelect: () => adjustPhase(-300) }] : []),
    ] : [] },
    { items: [
      { label: isMuted ? tr("Turn sounds on") : tr("Turn sounds off"), hint: 'M', icon: isMuted ? <Volume2 size={14} /> : <VolumeX size={14} />, onSelect: onToggleSound },
      { label: document.fullscreenElement ? tr("Exit fullscreen") : tr("Enter fullscreen"), icon: document.fullscreenElement ? <Minimize2 size={14} /> : <Maximize2 size={14} />, onSelect: toggleFullScreen },
      ...(canAdjustBlocking ? [{ label: blockingRequested ? tr("Turn blocking off") : tr("Turn blocking on"), icon: blockingRequested ? <ShieldOff size={14} /> : <Shield size={14} />,
        onSelect: () => onUpdateSessionState({ ...sessionState, blockingOverride: !blockingRequested }) }] : []),
    ] },
    { items: [{ label: tr("Tasks and blocking…"), icon: <ListTodo size={14} />, onSelect: () => setShowDetails(true) }] },
  ];

  return <>
    <TimerStage label={tr("Timer")} color={color} open={open} origin={origin} onLeave={() => onOpenChange?.(false)}
      corner={<button type="button" className="control-icon-button timer-more" aria-haspopup="menu" aria-expanded={!!menuAt} aria-label={tr("More")} title={tr("More")}
        onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setMenuAt({ x: box.right - 230, y: box.bottom + 6 }); }}><MoreHorizontal size={20} aria-hidden="true" /></button>}
      bar={<TimerBar share={share} title={title} time={time} paused={sessionState.isPaused} onTogglePause={togglePause} onOpen={() => onOpenChange?.(true)}
        note={onRetryCompletion ? tr("Control couldn’t save this session.") : leaveBlockedFlash || waiting ? note : sessionState.isPaused ? tr("Paused") : undefined} />}>
      <div className="timer-main">
        <TimerDial share={share} paused={sessionState.isPaused}>
          {sessionState.isPaused && <small>{tr("Paused")}</small>}
          <b className="control-display" role="timer" aria-label={time} data-long={time.length > 5 || undefined}><Rolling>{time}</Rolling></b>
          <span title={title}>{title}</span>
          {!sessionState.isChillMode && dashes.length > 1 && <div className="timer-dashes" role="img" aria-label={currentCycleLabel} title={currentCycleLabel}>
            {dashes.map((dash, index) => <i key={index} data-is={dash} />)}
          </div>}
        </TimerDial>
        <div className="timer-controls">
          <button type="button" className="is-main" onClick={togglePause}>
            {sessionState.isPaused ? <Play size={15} fill="currentColor" aria-hidden="true" /> : <Pause size={15} fill="currentColor" strokeWidth={0} aria-hidden="true" />}
            {sessionState.isPaused ? tr("Resume") : tr("Pause")}
          </button>
          <button type="button" onClick={finishTask} disabled={noEarlyEnd && !currentTask}>
            <Check size={16} aria-hidden="true" />{currentTask ? tr("Finished it") : tr("Finish")}
          </button>
          <button type="button" onClick={attemptStop} disabled={noEarlyEnd}><Square size={13} fill="currentColor" aria-hidden="true" />{tr("Stop")}</button>
        </div>
        <div className="timer-note">
          {onRetryCompletion ? <p role="alert">{tr("Control couldn’t save this session.")}{' '}
            <button type="button" className="control-quiet-button" onClick={onRetryCompletion}>{tr("Retry save")}</button></p>
            : <p role="status">{note ?? blockingError}</p>}
        </div>
      </div>
    </TimerStage>
    {menuAt && <Menu label={tr("Timer")} at={menuAt} groups={menuGroups} onClose={() => setMenuAt(null)} />}
    {showDetails && <Card label={tr("This session")} anchor={{ selector: '.timer-more' }} onCancel={() => setShowDetails(false)}
      onLeave={() => { setShowDetails(false); return true; }} onSubmit={handleAddQuickTask}>
      <div className="timer-card">
        <h2>{tr("This session")}</h2>
        {sessionTasks.length > 0 && <div className="timer-card-tasks">
          {sessionTasks.map(task => (
            <button key={task.id} type="button" disabled={task.completed} aria-pressed={task.id === currentTask?.id}
              title={task.completed ? undefined : tr("Click to make this the active target")}
              onClick={() => { if (task.id !== sessionState.activeTaskId) onUpdateSessionState({ ...sessionState, activeTaskId: task.id }); }}>
              <span>{stripDateSuffix(task.title)}</span>{(task.completed || task.id === currentTask?.id) && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>}
        <div className="control-card-row">
          <input type="text" className="timer-card-new" value={quickTaskInput} aria-label={tr("Add a task")} placeholder={tr("Add a task")}
            onChange={event => setQuickTaskInput(event.target.value)} />
        </div>
        {backlogTasks.length > 0 && <CardRow label={tr("Add from the list")}>
          <select value="" onChange={event => handleAddExistingTask(event.target.value)}>
            <option value="" disabled>{tr("Choose a task")}</option>
            {backlogTasks.map(task => <option key={task.id} value={task.id}>{stripDateSuffix(task.title)}</option>)}
          </select>
        </CardRow>}
        {currentTask?.targetCount != null && <CardRow label={`${currentTask.targetCountLabel || tr("Progress")}, ${language === 'ru' ? 'из' : 'of'} ${currentTask.targetCount}`}>
          <input type="number" min={0} max={currentTask.targetCount} value={currentTask.doneCount || 0}
            onChange={event => onUpdateTask({ ...currentTask, doneCount: Math.max(0, Math.min(currentTask.targetCount || 0, parseInt(event.target.value, 10) || 0)) }, currentTask)} />
        </CardRow>}
        {!!modes?.length && <CardRow label={tr("Next cycles")}>
          <select value={sessionState.modeId} title={tr("Switch mode for remaining cycles (current cycle keeps its timer)")}
            onChange={event => onSwitchModeForRemaining?.(event.target.value)}>
            {!modes.some(mode => mode.id === sessionState.modeId) && <option value={sessionState.modeId} disabled>{sessionState.modeId ? sessionState.modeName : tr("No mode")}</option>}
            {modes.map(mode => <option key={mode.id} value={mode.id}>{modeLabel(mode)}</option>)}
          </select>
        </CardRow>}
        {strictness && <div className="control-card-row"><span>{tr("Session strictness")}</span>
          <b>{{ open: language === 'ru' ? 'Свободный' : 'Open', guarded: tr("Guarded"), locked: tr("Locked") }[strictness]}</b></div>}
        <FocusBlockingRules rules={sessionState} active={blockingActive}
          status={blockingError ? tr("Needs attention") : blockingActive ? tr("Active") : blockingRequested ? tr("Inactive") : tr("Off")} />
        {selfControl && <p className="control-card-note">{tr("SelfControl restrictions run until expiry")}</p>}
        {scheduledEndAt && <p className="control-card-note">{tr("This session follows the planner’s end time")}</p>}
      </div>
    </Card>}
  </>;
};
