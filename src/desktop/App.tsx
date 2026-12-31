import { getLanguage, language, tr } from './language';
import { movePriorityTask } from './services/taskPriorityQueue';
import React, { Suspense, useState, useEffect, useEffectEvent, useCallback, useRef } from 'react';
import {
  ControlAppData,
  StudyMode,
  ModeFolder,
  Note,
  NoteFolder,
  ControlSession,
  UserSettings,
  DayPlan,
  ActiveSessionState,
  TaskItem,
  ScheduleBlock,
  PurposeSessionRequest,
  CompanionCommand,
} from './types';
import { ReducedMotionContext } from './hooks/useReducedMotion';
import { INITIAL_APP_DATA } from './services/defaultData';
import { storage } from './services/storage';
import { mutateSpazioTasks, spazioFailure, spazioRevision, spazioSuccess, spazioTaskList } from './services/spazioTasks';
import type { SpazioDispatch, SpazioReply } from './types/spazio';
import { THEMES } from './styles/themes';
import { normalizeThemeId } from './services/themeId';
import { Header, NavTab } from './components/Header';
import { tabForShortcut } from './components/navigation';
import { TasksView } from './components/TasksView';
import { ActiveSessionView } from './components/ActiveSessionView';
import { SessionCompletionView } from './components/SessionCompletionView';
import type { TimerOrigin } from './components/TimerStage';
import { blockForSession, shareAt, timerColor } from './services/timerView';
import { LeaveLockModal } from './components/LeaveLockModal';
import { CommandPalette } from './components/CommandPalette';
import { useSessionBlocking } from './features/session/useSessionBlocking';
import { buildSessionBlockingRequest } from './features/session/sessionBlocking';
import { blockerClient } from './services/blockerClient';
import { obsidianService } from './services/obsidian';
import { useObsidianTasks } from './features/obsidian/useObsidianTasks';
import { useWorkspaceData } from './hooks/useWorkspaceData';
import { plannerMd } from './services/plannerMarkdown';
import { isWorthSaving, recordSession, removeSessions, trackProgress, unfinishedSession } from './services/sessionRecord';
import { changedItem } from './services/undo';
import { useUndo } from './hooks/useUndo';
import { PageStage, type Enter } from './components/PageStage';
import { prepareBackup, restoreQuestion } from './services/backup';
import { isRecentRequest, noteLinkQuestion, sessionLinkQuestion } from './services/linkRequests';
import { blockingLocked, DEFAULT_STRICTNESS, hasBlockingRules, modeFor, startRules } from './services/sessionRules';
import { RecoveryScreen } from './components/RecoveryScreen';
import { StorageBanner } from './components/StorageBanner';
import { NoticeToast, type Notice } from './components/NoticeToast';
import { completePlannerBlock, creditTaskCycle, finishScheduledPlannerSession, savePlan, taskForPlannerBlock } from './features/planner/savePlan';
import { taskTiming } from './services/taskTiming';
import { stripDateSuffix } from './services/taskTitles';
import { planDay, planMessage } from './features/planner/planDay';
import { findTime, openBlocksOf, placeAt, planFrom, scheduleTask, takeOffCalendar } from './features/planner/findTime';
import type { NewTask } from './services/newTask';
import { hhmmToMinutes, toLocalDateStr } from './services/calendarGrid';
import { formatDayTime } from './services/formatDate';
import { deleteMode, modeUsage } from './services/modeDeletion';
import { clampCycles, resolveSessionCycles, resolveTaskWorkMinutes, resolveTaskBreakMinutes, DEFAULT_CYCLES } from './services/sessionFlow';
import { computeOccurrences, dueActions, getAutoExecSettings } from './services/autoExecPolicy';
import { blockKindOf } from './services/scheduleBlockKind';
import { googleSync } from './services/googleSync';
import { googleTaskFilter } from './services/googleDataScope';
import { defaultGoogleTaskDestination, deleteTasksFromData, saveTaskWithPlannerLink, taskPlannerScheduleError } from './services/googleTaskData';
import type { PlannerSaveOptions } from './features/planner/usePlannerBlocks';
import { FocusLauncher } from './components/FocusLauncher';
import { FeedbackComposer } from './components/FeedbackComposer';
import { INSTALLATION_ID_PATTERN } from './services/feedbackComposer';
import { useSystemDark } from './hooks/useSystemDark';
import { applyTimeStyle } from './services/timeStyle';
import { revealBlock } from './features/planner/revealBlock';
import type { MenuCommand } from './types/menu';
import type { SettingsGroup } from './components/SettingsView';
import { useSectionSwipe } from './hooks/useSectionSwipe';

// Secondary workspaces are intentionally loaded on demand. The timer and task
// launcher remain immediately available, while planner/analytics integrations
// no longer inflate startup cost for every launch.
const PlannerView = React.lazy(() => import('./components/PlannerView').then(({ PlannerView }) => ({ default: PlannerView })));
const ModesManager = React.lazy(() => import('./components/ModesManager').then(({ ModesManager }) => ({ default: ModesManager })));
const HistoryView = React.lazy(() => import('./components/HistoryView').then(({ HistoryView }) => ({ default: HistoryView })));
const SettingsView = React.lazy(() => import('./components/SettingsView').then(({ SettingsView }) => ({ default: SettingsView })));
const NotesView = React.lazy(() => import('./components/NotesView').then(({ NotesView }) => ({ default: NotesView })));

const WorkspaceLoading = () => (
  <div className="flex-1 grid place-items-center text-sm text-slate-500">{tr("Loading workspace…")}</div>
);

function resolveMode(data: ControlAppData): StudyMode {
  return data.modes.find((mode) => mode.id === data.settings.defaultModeId) ??
    data.modes[0] ?? INITIAL_APP_DATA.modes[0];
}

function scheduleOverrides(block: ScheduleBlock) {
  // A block without a timer has no length of its own to run; its task supplies it.
  const timed = block.workDuration > 0;
  return {
    workMins: timed ? block.workDuration : undefined,
    breakMins: timed ? block.breakDuration : undefined,
    cycles: block.cycleIndex != null ? 1 : timed ? block.cycles : undefined,
    blockingOverride: block.controlMode,
    sourceBlock: { id: block.id, date: block.date },
  };
}

export const App: React.FC = () => {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /** Guards the once-per-day anonymous ping across StrictMode effect replays. */
  const telemetrySentRef = useRef(false);
  /** Discards a stale opt-in if the user toggles again while the ID is generated. */
  const telemetryToggleRef = useRef(0);
  /** `back` is the page that Settings was opened from, and `group` the part of Settings to open. */
  const [{ tab: activeTab, enter, back, group }, setView] = useState<{ tab: NavTab; enter?: Enter; back: NavTab; group?: SettingsGroup }>({ tab: 'timer', back: 'timer' });
  // The timer fills the window over the page, or runs in a bar below it.
  const [timer, setTimer] = useState<{ open: boolean; origin: TimerOrigin }>({ open: false, origin: null });
  const setTimerOpen = useCallback((open: boolean) => setTimer(current => ({ ...current, open })), []);
  const showTab = useCallback((tab: NavTab, enter?: Enter, group?: SettingsGroup) =>
    setView(view => ({ tab, enter, group, back: view.tab === 'settings' ? view.back : view.tab })), []);
  const setActiveTab = useCallback((tab: NavTab, enter?: Enter, group?: SettingsGroup) => {
    setTimerOpen(false);
    showTab(tab, enter, group);
  }, [setTimerOpen, showTab]);
  // Keep the current view visible while React loads the next tab's module.
  const selectTab = useCallback((tab: NavTab, enter?: Enter, group?: SettingsGroup) => {
    // While a session runs, Focus is the timer.
    if (tab === 'timer' && activeSessionRef.current) return setTimerOpen(true);
    setTimerOpen(false);
    React.startTransition(() => showTab(tab, enter, group));
  }, [setTimerOpen, showTab]);
  // What was pressed last, so a timer can grow out of the task that started it.
  const pressed = useRef<{ box: DOMRect; at: number } | null>(null);
  useEffect(() => {
    const remember = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const element = target?.closest('[data-glide]') ?? target?.closest('button');
      if (element) pressed.current = { box: element.getBoundingClientRect(), at: performance.now() };
    };
    window.addEventListener('click', remember, true);
    return () => window.removeEventListener('click', remember, true);
  }, []);
  const [taskNavigation, setTaskNavigation] = useState<{ taskId: string } | null>(null);
  const [openModeId, setOpenModeId] = useState<string>();
  const [plannerTaskId, setPlannerTaskId] = useState<string | null>(null);
  const [plannerDate, setPlannerDate] = useState<string | null>(null);
  /** A note to open, or a new one when the id is null. */
  const [noteRequest, setNoteRequest] = useState<{ noteId: string | null } | null>(null);
  /** Something the menu asked of the Tasks page, done once it is there. */
  const [taskCommand, setTaskCommand] = useState<'write' | 'plan' | null>(null);
  useEffect(() => {
    if (!taskCommand || activeTab !== 'tasks') return;
    const page = document.querySelector('[data-page="tasks"]');
    if (taskCommand === 'write') page?.querySelector<HTMLElement>('.task-composer-input')?.focus();
    // The button knows whether to plan today or, in the evening, tomorrow.
    else page?.querySelector<HTMLElement>('.task-plan-button')?.click();
    setTaskCommand(null);
  }, [taskCommand, activeTab]);
  // Straight to the page, even when that is Focus and a session runs.
  const closeSettings = useCallback(() => React.startTransition(() => setActiveTab(back)), [back, setActiveTab]);
  useEffect(() => {
    if (activeTab !== 'settings') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.matches('input:not([type="checkbox"]), select');
      if (event.key === 'Escape' && !event.defaultPrevented && !typing && !document.querySelector('[role="dialog"]')) closeSettings();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeTab, closeSettings]);

  // Active Session state & Completed Session state
  const [activeSession, setActiveSession] = useState<ActiveSessionState | null>(null);
  const [finished, setFinished] = useState<{ session: ControlSession; color: string; share: number; blockId: string | null } | null>(null);
  const [failedSessionCompletion, setFailedSessionCompletion] = useState<ControlSession | null>(null);
  const finishingSessionRef = useRef(false);
  const [isStartingSession, setIsStartingSession] = useState<boolean>(false);
  const activeSessionRef = useRef<ActiveSessionState | null>(null);
  const restoreSession = useCallback((session: ActiveSessionState) => {
    activeSessionRef.current = session;
    setActiveSession(session);
    setTimer({ open: true, origin: null });
  }, []);
  const workspace = useWorkspaceData(restoreSession);
  const { data, dataRef, isLoaded, loadFailure, reloadWorkspace, updateAndPersistData, commitWorkspaceUpdate, restoreWorkspace, commitSpazioData, googleStatus } = workspace;
  const [notice, setNotice] = useState<Notice | null>(null);
  const showNotice = useCallback((message: string, onUndo?: () => void) =>
    setNotice(previous => ({ id: (previous?.id ?? 0) + 1, message, onUndo })), []);
  const showStillBlocked = useCallback((error: string, retry: () => void) =>
    setNotice(previous => ({
      id: (previous?.id ?? 0) + 1, message: `Websites may still be blocked. ${error}`,
      action: { label: tr("Try again"), run: retry },
    })), []);
  const { handleObsidianSynced, syncToObsidianIfEnabled } = useObsidianTasks(workspace, showNotice);
  applyTimeStyle(data.settings);
  const systemDark = useSystemDark();
  const theme = !data.settings.followSystemTheme ? data.settings.theme : systemDark ? 'dark' : 'light';
  const { change, undo, redo, undoStep, forget } = useUndo({
    dataRef, update: updateAndPersistData, calendarAccountId: googleStatus.calendarAccountId,
    onApplied: ({ before, after }, renames) => {
      const active = activeSessionRef.current;
      if (active && active.taskIds.some(id => renames.has(id))) {
        const swap = (id: string) => renames.get(id) ?? id;
        handleUpdateSessionState({
          ...active, taskIds: active.taskIds.map(swap), completedTaskIds: active.completedTaskIds.map(swap),
          activeTaskId: active.activeTaskId && swap(active.activeTaskId),
        });
      }
      if (before.modes !== after.modes) refreshActiveModeRestrictions(after.modes);
      syncToObsidianIfEnabled();
    },
  });
  type Step = ReturnType<typeof change>;
  /** Say what is gone, with a way back. */
  const showDeleted = (message: string, step: Step) => step && showNotice(message, () => undoStep(step));
  const startInFlightRef = useRef(false);
  const closeNotice = useCallback(() => setNotice(null), []);
  // The timer saves its progress every 30 seconds; this holds the exact figure.
  const liveWorkRef = useRef({ sessionId: '', seconds: 0 });
  const handleWorkSeconds = useCallback((sessionId: string, seconds: number) => {
    liveWorkRef.current = { sessionId, seconds };
  }, []);
  const purposeRequestInFlightRef = useRef<string | null>(null);
  const handledCommandRef = useRef<string | null>(null);

  // 30-Second Lock-in Leave Modal state
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState<boolean>(false);

  // Command Palette state
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);
  // Sync theme mode globally to documentElement for full DOM CSS theme awareness
  const currentTheme = THEMES[theme];
  useEffect(() => {
    const mode = currentTheme.isDark ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme-mode', mode);
    document.body.style.backgroundColor = currentTheme.bgPrimary;
    document.body.style.color = currentTheme.textPrimary;
    // Mirror the light/dark choice onto the Dock icon's brand mark.
    window.controlAPI?.setDockIconAppearance(currentTheme.isDark);
  }, [currentTheme]);

  // Accessibility: reduced motion + legibility-optimized typography
  useEffect(() => {
    const reduced = !!data.settings.reducedMotion;
    const dyslexic = !!data.settings.dyslexicFont;
    document.documentElement.dataset.reducedMotion = reduced ? 'true' : 'false';
    document.documentElement.dataset.typography = dyslexic ? 'dyslexic' : 'normal';
  }, [data.settings.reducedMotion, data.settings.dyslexicFont]);

  // Listen to IPC trigger for 30s Leave Lock Modal from window close or Cmd+Q
  useEffect(() => {
    if (window.controlAPI?.onTriggerLeaveModal) {
      const cleanup = window.controlAPI.onTriggerLeaveModal(() => {
        setIsLeaveModalOpen(true);
      });
      return cleanup;
    }
  }, []);

  useEffect(() => window.controlAPI?.onOpenFeedback?.(() => setFeedbackOpen(true)), []);
  const shownLanguage = getLanguage();
  useEffect(() => { void window.controlAPI?.setMenuLanguage?.(shownLanguage); }, [shownLanguage]);

  const {
    blockingActive: sessionBlockingActive,
    blockingError: sessionBlockingError,
    setBlockingActive: setSessionBlockingActive,
    setBlockingError: setSessionBlockingError,
    rememberBlockingError,
  } = useSessionBlocking({
    isLoaded,
    activeSession,
    activeSessionRef,
    dataRef,
    blockingEnabled: data.settings.blockingEnabled !== false,
    onStillBlocked: showStillBlocked,
  });

  useEffect(() => {
    if (import.meta.env.MODE !== 'website-demo' || !isLoaded) return;

    const applyDemoTheme = () => {
      const demoTheme = document.documentElement.dataset.controlDemoTheme;
      if (!demoTheme) return;
      const theme = normalizeThemeId(demoTheme);
      updateAndPersistData((prev) => prev.settings.theme === theme
        ? prev
        : { ...prev, settings: { ...prev.settings, theme } });
    };

    applyDemoTheme();
    document.addEventListener('control-demo-theme', applyDemoTheme);
    return () => document.removeEventListener('control-demo-theme', applyDemoTheme);
  }, [isLoaded, updateAndPersistData]);

  // Opt-in anonymous telemetry: at most one "active" event per UTC day.
  // Everything here is silent by design, including network failures.
  useEffect(() => {
    if (!isLoaded || telemetrySentRef.current) return;
    const api = window.controlAPI;
    const settings = dataRef.current.settings;
    if (!api?.submitTelemetry || !settings.feedbackTelemetryConsent) return;
    const id = settings.installationId || '';
    if (!INSTALLATION_ID_PATTERN.test(id)) return;
    const day = new Date().toISOString().slice(0, 10);
    telemetrySentRef.current = true;
    if (settings.lastTelemetryDate === day) return;
    void (async () => {
      try {
        await api.submitTelemetry({ installationId: id, eventType: 'active' });
      } catch { /* opt-in telemetry never surfaces an error to the user */ }
      finally {
        updateAndPersistData((prev) => ({
          ...prev,
          settings: { ...prev.settings, lastTelemetryDate: day },
        }));
      }
    })();
  }, [isLoaded, data.settings.feedbackTelemetryConsent, data.settings.installationId,
    data.settings.lastTelemetryDate, dataRef, updateAndPersistData]);

  // ── Automatic time tracking + distraction autopsy (main → renderer) ─────
  // Samples and kill events arrive here; the renderer owns caps/retention and
  // attaches the active session's mode to distraction events.
  useEffect(() => {
    const api = window.controlAPI;
    if (!api?.onActivitySample || !api?.onDistractionBlocked) return;
    const stopSamples = api.onActivitySample((sample) => {
      if (!sample || typeof sample.t !== 'number' || typeof sample.app !== 'string') return;
      updateAndPersistData((prev) => ({
        ...prev,
        activitySamples: [...(prev.activitySamples || []), { t: sample.t, app: sample.app }].slice(-3000),
      }));
    });
    const stopDistractions = api.onDistractionBlocked((event) => {
      if (!event || typeof event.t !== 'number' || !event.name) return;
      const active = activeSessionRef.current;
      updateAndPersistData((prev) => ({
        ...prev,
        distractions: [
          ...(prev.distractions || []),
          {
            t: event.t,
            kind: event.kind,
            name: event.name,
            ...(active ? { modeId: active.modeId, modeName: active.modeName } : {}),
          },
        ].slice(-1000),
      }));
    });
    return () => {
      stopSamples();
      stopDistractions();
    };
  }, [updateAndPersistData]);

  // Track app activity once data is loaded, unless it is turned off in Settings.
  const activityTracking = data.settings.activityTracking?.enabled !== false;
  useEffect(() => {
    if (!isLoaded) return;
    window.controlAPI?.setActivityTrackingEnabled(activityTracking).catch(() => undefined);
  }, [isLoaded, activityTracking]);

  // ── Quick notes captured from anywhere (global shortcut / menu bar) ──
  // The main process appends to the file store; fold the same note objects
  // into renderer state (deduped) so the next save keeps them.
  useEffect(() => {
    const api = window.controlAPI;
    if (!api?.onNotesChanged) return;
    return api.onNotesChanged((notes) => {
      if (!Array.isArray(notes) || notes.length === 0) return;
      updateAndPersistData((prev) => {
        const existing = new Set((prev.notes || []).map((n) => n.id));
        const fresh = notes.filter((n) => n && n.id && !existing.has(n.id));
        if (fresh.length === 0) return prev;
        return { ...prev, notes: [...(prev.notes || []), ...fresh] };
      });
    });
  }, [updateAndPersistData]);

  // ── Companion commands (notes from Relay) ─────────────────────────────
  // Control remains the source of truth: Relay only asks for a change and
  // Control applies it to the same store the UI and widgets use.
  useEffect(() => {
    const api = window.controlAPI;
    // Before the workspace is loaded, a note would be saved into an empty one.
    if (!isLoaded || !api?.onCompanionCommand) return;
    return api.onCompanionCommand((command: CompanionCommand) => {
      if (!command?.note || handledCommandRef.current === command.id) return;
      handledCommandRef.current = command.id;
      api.acknowledgeCompanionCommand(command.id).catch(() => undefined);
      if (!isRecentRequest(command.createdAt)) return;
      const question = noteLinkQuestion(command, dataRef.current.notes ?? []);
      if (!question || !confirm(question)) return;
      if (command.action === 'note.upsert') {
        const content = (command.note.content || '').slice(0, 20000);
        if (!content.trim()) return;
        const now = new Date().toISOString();
        updateAndPersistData((prev) => {
          const notes = prev.notes || [];
          const index = command.note?.id ? notes.findIndex((n) => n.id === command.note!.id) : -1;
          if (index >= 0) {
            const existing = notes[index];
            const updated: Note = {
              ...existing,
              content,
              updatedAt: now,
              ...(command.note?.folderId !== undefined
                ? { folderId: command.note.folderId || undefined }
                : {}),
            };
            const nextNotes = [...notes];
            nextNotes[index] = updated;
            return { ...prev, notes: nextNotes };
          }
          const note: Note = {
            id: command.note?.id || `note-relay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content,
            createdAt: now,
            updatedAt: now,
            ...(command.note?.folderId ? { folderId: command.note.folderId } : {}),
          };
          return { ...prev, notes: [...notes, note] };
        });
      } else if (command.action === 'note.delete' && command.note.id) {
        updateAndPersistData((prev) => ({
          ...prev,
          notes: (prev.notes || []).filter((note) => note.id !== command.note!.id),
        }));
      }
    });
  }, [dataRef, isLoaded, updateAndPersistData]);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  // Task Handlers
  const handleAddTask = (title: string, { modeId, timing, priority, date, time }: NewTask = {}): TaskItem => {
    const googleTask = defaultGoogleTaskDestination(googleStatus.tasks);
    const newTask: TaskItem = {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      title: title.trim(),
      completed: false,
      order: dataRef.current.tasks.length,
      modeId,
      ...(priority ? { priority } : {}),
      ...(googleTask ? { googleTask } : {}),
      ...(timing ? { cycles: clampCycles(timing.cycles, 1), workMinutes: timing.work, breakMinutes: timing.rest } : {}),
      ...(date ? { scheduledDate: date } : {}),
      createdAt: new Date().toISOString(),
    };
    change((prev) => {
      const next = { ...prev, tasks: [...prev.tasks, newTask] };
      return date && time ? placeAt(next, newTask.id, date, hhmmToMinutes(time), googleStatus) : next;
    });
    syncToObsidianIfEnabled();
    return newTask;
  };

  const handleAddQueueTask = useCallback((title: string): TaskItem => {
    const newTask: TaskItem = {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      title: title.trim(),
      completed: false,
      order: dataRef.current.tasks.length,
      modeId: activeSessionRef.current?.modeId,
      googleTask: defaultGoogleTaskDestination(googleStatus.tasks),
      createdAt: new Date().toISOString(),
    };

    updateAndPersistData((prev) => {
      const updatedTasks = [...prev.tasks, newTask];
      let updatedActive = prev.activeSession || activeSessionRef.current;
      if (updatedActive) {
        const nextTaskIds = updatedActive.taskIds.includes(newTask.id)
          ? updatedActive.taskIds
          : [...updatedActive.taskIds, newTask.id];
        const nextActiveId = updatedActive.activeTaskId || newTask.id;
        updatedActive = {
          ...updatedActive,
          taskIds: nextTaskIds,
          activeTaskId: nextActiveId,
        };
        setActiveSession(updatedActive);
        activeSessionRef.current = updatedActive;
      }
      syncToObsidianIfEnabled();
      return {
        ...prev,
        tasks: updatedTasks,
        activeSession: updatedActive,
      };
    });

    return newTask;
  }, [dataRef, googleStatus.tasks, syncToObsidianIfEnabled, updateAndPersistData]);

  const handleAddExistingTaskToQueue = useCallback((taskId: string) => {
    updateAndPersistData((prev) => {
      const active = prev.activeSession || activeSessionRef.current;
      if (!active || active.taskIds.includes(taskId) || !prev.tasks.some(task => task.id === taskId)) return prev;

      const nextTaskIds = [...active.taskIds, taskId];
      const nextActiveId = active.activeTaskId || taskId;
      const updatedActive = {
        ...active,
        taskIds: nextTaskIds,
        activeTaskId: nextActiveId,
      };
      setActiveSession(updatedActive);
      activeSessionRef.current = updatedActive;
      return {
        ...prev,
        activeSession: updatedActive,
      };
    });
  }, [updateAndPersistData]);

  const handleUpdateTask = (task: TaskItem, expected: TaskItem, key?: string): boolean => {
    if (dataRef.current.tasks.find(item => item.id === task.id) !== expected) {
      window.alert(tr("This task changed. Review its current values before editing it again."));
      return false;
    }
    const scheduleError = taskPlannerScheduleError(dataRef.current, expected, task);
    if (scheduleError) {
      window.alert(scheduleError);
      return false;
    }
    if (expected.completed && !task.completed && task.sessionId && task.sessionId === activeSessionRef.current?.id) {
      // Reopened during the session that finished it, so that session no longer did.
      task = { ...task, sessionId: undefined };
    }
    change(prev => saveTaskWithPlannerLink(prev, task, googleStatus.calendarAccountId), key);
    syncToObsidianIfEnabled();
    return true;
  };

  /** Change some fields of a task as it is now, so typing never fights a sync. */
  const handleEditTask = (taskId: string, patch: Partial<TaskItem>, key?: string): boolean => {
    const current = dataRef.current.tasks.find(item => item.id === taskId);
    return !!current && handleUpdateTask({ ...current, ...patch }, current, key);
  };

  const handleScheduleTask = (taskId: string, date: string, time?: string) => {
    change(prev => scheduleTask(prev, taskId, date, time, googleStatus), `${taskId}:schedule`);
    syncToObsidianIfEnabled();
  };

  const handleFindTime = (taskId: string, date: string): boolean => {
    const now = new Date();
    const next = findTime(dataRef.current, taskId, date, planFrom(date === toLocalDateStr(now) ? now.getHours() * 60 + now.getMinutes() : undefined), googleStatus);
    if (!next) return false;
    change(next);
    syncToObsidianIfEnabled();
    return true;
  };

  /** Give every open task a time on one day, or only one of them. Returns what got a place. */
  const handlePlanDay = (date: string, taskId?: string) => {
    const now = new Date();
    const today = toLocalDateStr(now);
    const result = planDay(dataRef.current, date, { date: today, minutes: now.getHours() * 60 + now.getMinutes() }, googleStatus,
      { busyWith: activeSessionRef.current?.taskIds, only: taskId });
    const step = result.planned.length ? change(result.data) : undefined;
    if (step) syncToObsidianIfEnabled();
    showNotice(planMessage(result, date === today, taskId), step && (() => undoStep(step)));
    return result.planned;
  };

  const handleTakeOffCalendar = (taskId: string) => {
    const task = dataRef.current.tasks.find(item => item.id === taskId);
    if (!task) return;
    // Undo covers everything in Control. Only ask first when Google changes too.
    if (openBlocksOf(dataRef.current, task).some(block => block.googleCalendarEventId) && !confirm(language === 'ru'
      ? `Убрать «${stripDateSuffix(task.title)}» из плана и из Google Календаря?` : `Take “${stripDateSuffix(task.title)}” off the plan and off Google Calendar?`)) return;
    const step = change(prev => takeOffCalendar(prev, taskId, googleStatus));
    syncToObsidianIfEnabled();
    showDeleted(language === 'ru' ? `Удалено из плана: «${stripDateSuffix(task.title)}»` : `Took “${stripDateSuffix(task.title)}” off the calendar`, step);
  };

  const handleDeleteTask = (taskId: string) => {
    const task = dataRef.current.tasks.find(item => item.id === taskId);
    if (task?.spazioProjectId && !confirm(language === 'ru' ? `Удалить «${task.title}» из Control и проекта Spazio?` : `Delete “${task.title}” from Control and its linked Spazio project?`)) return;
    if (!task) return;
    const current = dataRef.current;
    const next = deleteTasksFromData(current, item => item.id === taskId, { calendarAccountId: googleStatus.calendarAccountId });
    // Undo covers everything in Control. Only ask first when Google changes too.
    const google = [];
    if (task.googleTask) google.push(tr("its Google Task"));
    if ((next.googleTaskCalendarDeletions?.length ?? 0) > (current.googleTaskCalendarDeletions?.length ?? 0)) {
      google.push(tr("any older copies Control created in Google Calendar"));
    }
    if (google.length && !confirm(language === 'ru' ? `Удалить «${task.title}» и ${google.join(' и ')}?` : `Delete “${task.title}” and ${google.join(tr(" and "))}?`)) return;
    const step = change(next);
    syncToObsidianIfEnabled();
    showDeleted(language === 'ru' ? `Задача «${stripDateSuffix(task.title)}» удалена` : `Deleted “${stripDateSuffix(task.title)}”${next.plans !== current.plans ? tr(" and its Planner blocks") : ''}`, step);
  };

  const handleReorderTasks = (sourceId: string, priority: 'high' | 'medium' | 'low', targetId?: string, after = false) => {
    change(prev => {
      const tasks = movePriorityTask(prev.tasks, sourceId, priority, targetId, after);
      if (tasks === prev.tasks) return prev;
      syncToObsidianIfEnabled();
      return { ...prev, tasks };
    });
  };

  const handleClearCompletedTasks = (ids: string[]) => {
    const chosen = new Set(ids);
    const completed = dataRef.current.tasks.filter(task => task.completed && chosen.has(task.id));
    if (!completed.length) return;
    const linked = [
      [completed.filter(task => task.googleTask).length, 'Google Tasks'],
      [completed.filter(task => task.spazioProjectId).length, 'Spazio'],
    ].filter(([count]) => count).map(([count, name]) => `${count} linked to ${name}`);
    // Undo covers everything in Control. Only ask first when another app changes too.
    if (linked.length && !confirm(language === 'ru' ? `Удалить выполненные задачи (${completed.length}), включая связанные данные Google и Spazio?` : `Delete ${completed.length} completed task${completed.length === 1 ? '' : 's'}, including ${linked.join(tr(" and "))}?`)) return;
    const step = change((prev) => deleteTasksFromData(prev, task => task.completed && chosen.has(task.id), { keepPlannerBlocks: true }));
    syncToObsidianIfEnabled();
    showDeleted(language === 'ru' ? `Удалено выполненных задач: ${completed.length}` : `Deleted ${completed.length} completed task${completed.length === 1 ? '' : 's'}`, step);
  };

  // Start Control Session
  const handleStartSession = async (
    mode: StudyMode,
    selectedTaskIds: string[] = [],
    overrides?: {
      workMins?: number;
      breakMins?: number;
      cycles?: number;
      taskTitle?: string;
      blockingOverride?: boolean;
      /** The Planner started this on its own. */
      automatic?: boolean;
      /** Refuse to start without blocking, as Focus does. */
      mustBlock?: boolean;
      spazio?: { validate: () => string | undefined; report: (error: string) => void };
      /** Planner block that launched this run; marked done when its cycle ends. */
      sourceBlock?: { id: string; date: string };
      scheduledEndAt?: number;
      validateScheduledStart?: () => boolean;
    }
  ): Promise<boolean> => {
    // Lock before the first await (admin auth, confirm, blocking). Without
    // this, double clicks spawn concurrent start flows and double prompts.
    if (activeSessionRef.current || startInFlightRef.current) return false;
    startInFlightRef.current = true;
    setIsStartingSession(true);
    const origin = !overrides?.automatic && !overrides?.spazio && pressed.current && performance.now() - pressed.current.at < 1000
      ? pressed.current.box : null;

    try {
    const spazio = overrides?.spazio;
    const requestedTask = overrides?.taskTitle?.trim();
    // Without a task's own time, a session runs for the length set on Focus.
    const focusLength = dataRef.current.settings.quickFocusMinutes;
    const newTask = requestedTask ? {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      title: requestedTask,
      completed: false,
      order: dataRef.current.tasks.length,
      modeId: mode.id,
      ...(focusLength ? { workMinutes: focusLength, cycles: 1 } : {}),
      createdAt: new Date().toISOString(),
    } satisfies TaskItem : null;
    const taskIds = newTask ? [newTask.id, ...selectedTaskIds] : selectedTaskIds;

    // Timing lives on the task. A session without one uses the length typed on
    // Focus, or the duration an older mode still carries.
    const firstTask = taskIds.length
      ? dataRef.current.tasks.find((t) => t.id === taskIds[0])
      : null;
    const timing = firstTask ? taskTiming(firstTask, dataRef.current.modes) : undefined;
    const workMins = resolveTaskWorkMinutes(null, overrides?.workMins, timing?.work ?? focusLength ?? mode.workDuration);
    const breakMins = resolveTaskBreakMinutes(null, overrides?.breakMins, timing?.rest ?? mode.breakDuration);
    const initialSecs = workMins * 60;
    // Cycles: explicit per-session override wins, then the strongest per-task
    // choice among the attached tasks, then the mode fallback (for tasks and
    // flows that predate per-task cycles). B-07: with no explicit override,
    // the queue is 1:1 — a longer task queue extends the run so no queued
    // task is silently ignored.
    let totalCycles = resolveSessionCycles({
      tasks: dataRef.current.tasks,
      taskIds,
      modeCycles: timing?.cycles ?? (focusLength ? 1 : mode.cycles) ?? DEFAULT_CYCLES,
      overrideCycles: overrides?.cycles,
    });
    if (overrides?.cycles === undefined && taskIds.length > totalCycles) {
      // B-07/B-20: the queue is 1:1 so nothing queued is silently ignored —
      // but calendar-mirrored tasks (`task-cal-*`) are planner events, not
      // chosen work: planning a day must not lengthen the next timer.
      const countable = taskIds.filter((id) => {
        const t = dataRef.current.tasks.find((task) => task.id === id);
        return !t || t.source !== 'calendar';
      });
      if (countable.length > totalCycles) {
        totalCycles = Math.min(12, Math.max(1, countable.length));
      }
    }
    // Snapshot how far along each attached task already is (it may have been
    // paused/quit after earlier cycles). The timer shows "cycle x of z" by
    // adding these offsets to this session's own cycle counter.
    const taskCycleOffsets: Record<string, number> = {};
    for (const id of taskIds) {
      const t = dataRef.current.tasks.find((x) => x.id === id);
      const done = t?.cyclesCompleted || 0;
      if (done > 0) taskCycleOffsets[id] = done;
    }

    const settings = dataRef.current.settings;
    const rules = startRules({
      mode, setting: settings.sessionStrictness, automatic: overrides?.automatic, mustBlock: overrides?.mustBlock,
      blockingEnabled: settings.blockingEnabled !== false, blockingOverride: overrides?.blockingOverride,
    });
    const newSessionState: ActiveSessionState = {
      id: `session-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      modeId: mode.id,
      modeName: mode.name,
      modeIcon: mode.icon || 'Shield',
      modeColor: mode.color || '#38bdf8',
      isChillMode: false,
      workDurationMins: workMins,
      breakDurationMins: breakMins,
      totalCycles,
      currentCycle: 1,
      phase: 'work',
      // The timestamp is filled after Control has activated this Mode's
      // restrictions, keeping the timer and enforcement in one start action.
      phaseStartTime: 0,
      phaseDurationSeconds: initialSecs,
      accumulatedWorkSeconds: 0,
      completedCyclesCount: 0,
      isPaused: false,
      pauseStartedAt: null,
      totalPauseSecondsThisPhase: 0,
      totalPauseSecondsAllPhases: 0,
      taskIds,
      activeTaskId: taskIds[0] || null,
      completedTaskIds: [],
      blocklist: mode.blocklist,
      blockedApps: mode.blockedApps || [],
      allowlist: mode.allowlist || [],
      allowedApps: mode.allowedApps || [],
      websiteRestrictionMode: mode.websiteRestrictionMode || 'blocklist',
      appRestrictionMode: mode.appRestrictionMode || 'blocklist',
      blockingStrategy: mode.blockingStrategy,
      blockingOverride: rules.blockingOverride,
      strictness: rules.strictness,
      countTowardStats: mode.countTowardStats ?? true,
      allowBreakWebsites: rules.allowBreakWebsites,
      startedAt: new Date().toISOString(),
      longBreakDurationMins: mode.longBreakDuration || 0,
      longBreakInterval: mode.longBreakInterval || 0,
      taskDwellSeconds: {},
      daySeconds: {},
      taskCycleOffsets,
      sourceBlockId: overrides?.sourceBlock?.id,
      sourceBlockDate: overrides?.sourceBlock?.date,
      scheduledEndAt: overrides?.scheduledEndAt,
    };

    const preflightError = spazio?.validate();
    if (preflightError) {
      spazio?.report(preflightError);
      return false;
    }
    const blockingResult = await blockerClient.syncSessionBlocking(
      buildSessionBlockingRequest(newSessionState, dataRef.current.settings.blockingEnabled !== false)
    );
    const blocking = { enforced: blockingResult.active, error: blockingResult.error };
    lastBlockingOutcome.current = blocking;
    setSessionBlockingActive(blockingResult.active);
    setSessionBlockingError(blockingResult.error || null);
    // The declarative effect will immediately re-send this same state. Mark
    // the error as already announced so a failed/cancelled prompt does not
    // produce a duplicate notification from that second sync.
    rememberBlockingError(blockingResult.error);
    const rollbackSpazioStart = async (error: string): Promise<false> => {
      const stopped = await blockerClient.stopSessionBlocking();
      setSessionBlockingActive(stopped.active);
      setSessionBlockingError(stopped.error || null);
      lastBlockingOutcome.current = { enforced: stopped.active, error: stopped.error };
      spazio?.report(stopped.error ? `${error} ${stopped.error}` : error);
      return false;
    };
    if (spazio && (!blockingResult.success || !blocking.enforced || blocking.error)) {
      return await rollbackSpazioStart(blocking.error || tr("This mode did not activate blocking. Check its Shield settings in Control."));
    }
    if (rules.blockingRequired && (!blockingResult.success || !blocking.enforced || blocking.error)) {
      await blockerClient.stopSessionBlocking();
      setSessionBlockingActive(false);
      setSessionBlockingError(null);
      alert(blocking.error || tr("Blocking could not be started. Check your Shield settings."));
      return false;
    }
    if (blocking.error) {
      const coverage = blocking.enforced
        ? tr("Only partial blocking is active.")
        : tr("No blocking is active.");
      // The Planner starts sessions while nobody may be there to answer.
      const continueWithoutFullShield = overrides?.automatic || confirm(
        `Control could not fully enable your Shield. ${coverage}\n\n${blocking.error}\n\nStart the timer anyway?`
      );
      if (!continueWithoutFullShield) {
        await blockerClient.stopSessionBlocking();
        setSessionBlockingActive(false);
        setSessionBlockingError(null);
        lastBlockingOutcome.current = { enforced: false };
        return false;
      }
      window.controlAPI?.sendNotification?.(
        tr("Shield needs attention"),
        `${blocking.error} ${coverage}`
      );
    }
    if (overrides?.validateScheduledStart && !overrides.validateScheduledStart()) {
      const stopped = await blockerClient.stopSessionBlocking();
      setSessionBlockingActive(stopped.active);
      setSessionBlockingError(stopped.error || null);
      return false;
    }
    const phaseStartTime = Date.now();
    const scheduledEndAt = newSessionState.scheduledEndAt;
    const phaseDurationSeconds = scheduledEndAt && totalCycles === 1
      ? Math.min(initialSecs, Math.max(1, Math.round((scheduledEndAt - phaseStartTime) / 1000)))
      : initialSecs;
    const startedSession = { ...newSessionState, phaseStartTime, phaseDurationSeconds, startedAt: new Date(phaseStartTime).toISOString(), lastActiveAt: phaseStartTime };
    if (spazio) {
      const error = await storage.afterPendingSaves(() => {
        const validation = spazio.validate();
        if (validation) return validation;
        return commitSpazioData({ activeSession: startedSession }) ? undefined : tr("Control could not save the session.");
      });
      if (error) return await rollbackSpazioStart(error);
    } else {
      updateAndPersistData((prev) => ({
        ...prev,
        tasks: newTask ? [...prev.tasks, newTask] : prev.tasks,
        activeSession: startedSession,
      }));
    }
    activeSessionRef.current = startedSession;
    setActiveSession(startedSession);
    setFinished(null);
    setTimer({ open: true, origin: origin ?? 'bar' });
    if (newTask) syncToObsidianIfEnabled();
    return true;
    } finally {
      startInFlightRef.current = false;
      setIsStartingSession(false);
    }
  };

  // Native entry points are subscribed once, but must always invoke the latest
  // session-start implementation without re-subscribing on every render.
  const startSessionRef = useRef(handleStartSession);
  startSessionRef.current = handleStartSession;

  useEffect(() => {
    const api = window.controlAPI;
    if (!isLoaded || !api?.onSpazioRequest) return;
    const handleRequest = async ({ deadline, request }: SpazioDispatch): Promise<SpazioReply> => {
      const expired = () => Date.now() >= deadline;
      const timeout = tr("The request expired. Refresh before retrying.");
      if (expired()) return spazioFailure(timeout);
      const current = dataRef.current;
      if (request.action === 'list' || request.action === 'candidates') return spazioTaskList(current, request);

      if (request.action === 'open' || request.action === 'focus') {
        const task = request.taskId ? current.tasks.find(item =>
          item.id === request.taskId && item.spazioProjectId === request.projectId) : undefined;
        if (request.taskId && !task) return spazioFailure(tr("This task is no longer linked to this project."));
        if (task && googleTaskFilter(current)(task)) return spazioFailure(tr("This task syncs with Google, so it is not available in Spazio."));
        if (request.action === 'open' && task) {
          setIsCommandPaletteOpen(false);
          setActiveTab('tasks');
          setTaskNavigation({ taskId: task.id });
          return spazioSuccess();
        }
        if (task && (task.completed || spazioRevision(task) !== request.revision)) {
          return spazioFailure(tr("The task changed or is complete. Refresh before starting focus."));
        }
        if (activeSessionRef.current || startInFlightRef.current) return spazioFailure(tr("A Control session is already active or starting."));
        const modeId = task?.modeId || request.modeId || current.settings.defaultModeId;
        const mode = current.modes.find(item => item.id === modeId);
        if (!mode) return spazioFailure(tr("The configured Control mode no longer exists."));
        if (!hasBlockingRules(mode)) {
          return spazioFailure(tr("This mode has no blocking rules. Configure its Shield in Control."));
        }
        if (mode.blockingStrategy === 'selfcontrol' && mode.blocklist.length) {
          return spazioFailure(tr("This mode uses irreversible SelfControl website blocking. Start it directly in Control."));
        }
        const validate = () => {
          if (expired()) return timeout;
          const latest = dataRef.current;
          if (latest.settings.blockingEnabled === false) return tr("Enable blocking in Control before starting focus.");
          if (latest.modes.find(item => item.id === modeId) !== mode ||
              (task && !latest.tasks.includes(task))) return tr("The task or mode changed while focus was starting.");
          if (activeSessionRef.current) return tr("Another Control session is already active.");
          return undefined;
        };
        let error = tr("Control did not start the focus session.");
        const started = await startSessionRef.current(mode, task ? [task.id] : [], {
          blockingOverride: true,
          spazio: { validate, report: message => { error = message; } },
        });
        return started ? spazioSuccess() : spazioFailure(error);
      }

      return storage.afterPendingSaves(() => {
        if (expired()) return spazioFailure(timeout);
        const latest = dataRef.current;
        const { reply, tasks } = mutateSpazioTasks(latest, request);
        if (!tasks) return reply;
        if (!commitSpazioData({ tasks })) return spazioFailure(tr("Control could not save the task change."));
        syncToObsidianIfEnabled();
        return reply;
      });
    };
    const unsubscribe = api.onSpazioRequest(dispatch => {
      void handleRequest(dispatch)
        .catch(() => spazioFailure(tr("Control could not complete the request.")))
        .then(reply => api.replyToSpazio(dispatch.id, reply))
        .catch(() => undefined);
    });
    void api.spazioReady().catch(() => undefined);
    return unsubscribe;
  }, [commitSpazioData, dataRef, isLoaded, setActiveTab, syncToObsidianIfEnabled]);

  // Purpose hands Control an exact Mode ID. No duration, blocklist, or mode
  // profile crosses the app boundary, so Modes stay the single source of truth.
  // control:// URLs may carry a mode *name* instead — resolve that too.
  const startPurposeSession = useCallback(async (request: PurposeSessionRequest) => {
    if (purposeRequestInFlightRef.current === request.id) return;
    purposeRequestInFlightRef.current = request.id;
    // Taken off the queue first, so one link is asked about once and can never start a session later.
    if (!await window.controlAPI?.acknowledgePurposeSessionRequest(request.id).catch(() => false)) return;
    if (!isRecentRequest(request.createdAt)) return;
    if (activeSessionRef.current || startInFlightRef.current) {
      window.controlAPI?.sendNotification(tr("Session not started"), tr("A link asked to start a session while one was already running."));
      return;
    }

    const wanted = request.modeId.trim();
    const mode =
      data.modes.find((candidate) => candidate.id === wanted) ||
      data.modes.find((candidate) => candidate.name.toLowerCase() === wanted.toLowerCase());
    if (!mode) {
      window.controlAPI?.sendNotification(
        tr("Purpose could not start a session"),
        tr("The selected Control Mode no longer exists.")
      );
      return;
    }

    if (!confirm(sessionLinkQuestion(mode.name, request.purpose))) return;
    await startSessionRef.current(mode, [], { taskTitle: request.purpose });
  }, [data]);

  useEffect(() => {
    if (!isLoaded || !window.controlAPI?.getPurposeSessionRequest) return;
    const checkForPurposeSession = () => {
      window.controlAPI?.getPurposeSessionRequest
        ?.()
        .then((request) => {
          if (request) void startPurposeSession(request);
        })
        .catch(() => undefined);
    };
    checkForPurposeSession();
    return window.controlAPI.onPurposeSessionRequested?.(checkForPurposeSession);
  }, [isLoaded, startPurposeSession]);

  // ── Automatic study-day execution (main-process scheduler) ───────────────
  // The main process owns timers/notifications and asks us to start/end
  // sessions. We stay authoritative: an active manual session always wins,
  // and the existing session engine does the actual work (no second engine).
  const [autoExecFinishSignal, setAutoExecFinishSignal] = useState(0);
  const [autoExecFinishSessionId, setAutoExecFinishSessionId] = useState<string | null>(null);
  const autoExecEndWaiterRef = useRef<(() => void) | null>(null);
  // Outcome of the most recent session start's blocking attempt. Read by the
  // auto-execution start handler right after starting (starts are serialized
  // by the active-session guard, so this cannot race).
  const lastBlockingOutcome = useRef<{ enforced: boolean; error?: string } | null>(null);
  useEffect(() => {
    const api = window.controlAPI;
    if (!isLoaded || !api?.onAutoExecStart || !api?.onAutoExecEnd) return;

    const stopStart = api.onAutoExecStart(async (req) => {
      try {
        const data = dataRef.current;
        const block = data.plans[req.date]?.blocks.find((b) => b.id === req.blockId);
        const validateScheduledStart = () => {
          const current = dataRef.current;
          const latest = current.plans[req.date]?.blocks.find(item => item.id === req.blockId);
          if (!block || !latest || !getAutoExecSettings(current).enabled ||
              block.modeId !== latest.modeId || block.controlMode !== latest.controlMode ||
              block.workDuration !== latest.workDuration || block.breakDuration !== latest.breakDuration ||
              block.cycles !== latest.cycles || block.cycleIndex !== latest.cycleIndex) return false;
          const pendingTask = taskForPlannerBlock(current.tasks, latest);
          if (pendingTask?.completed || (latest.taskId && !pendingTask) ||
              pendingTask?.id !== taskForPlannerBlock(data.tasks, block)?.id) return false;
          const now = Date.now();
          return computeOccurrences(current, now).some(occ =>
            occ.blockId === req.blockId && occ.date === req.date && occ.kind === 'task' &&
            occ.startAtMs === req.startAtMs && occ.endAtMs === req.endAtMs && dueActions(occ, undefined, now).includes('start'));
        };
        if (!block || !validateScheduledStart()) return { success: true, started: false, reason: 'schedule-changed' };
        if (activeSessionRef.current) return { success: true, started: false, reason: 'session-active' };
        const mode = data.modes.find((m) => m.id === block.modeId);
        if (!mode) return { success: true, started: false, reason: 'mode-missing' };
        // Linked to the block's task so cycles credit it and "cycle x of z"
        // keeps counting across sittings. Blocking arms via the normal path.
        const task = taskForPlannerBlock(data.tasks, block);
        const started = await startSessionRef.current(mode, task ? [task.id] : [], {
          ...scheduleOverrides(block), automatic: true, scheduledEndAt: req.endAtMs, validateScheduledStart,
        });
        if (!started) return { success: true, started: false, reason: validateScheduledStart() ? 'session-active' : 'schedule-changed' };
        const blocking = lastBlockingOutcome.current;
        lastBlockingOutcome.current = null;
        return {
          success: true,
          started: true,
          blockingEnforced: blocking?.enforced,
          blockingError: blocking?.error,
        };
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    const stopEnd = api.onAutoExecEnd(async (req) => {
      try {
        const active = activeSessionRef.current;
        if (!active || active.sourceBlockId !== req.blockId || active.sourceBlockDate !== req.date ||
            (req.endAtMs !== undefined && active.scheduledEndAt !== req.endAtMs)) {
          // Session already ended, differs, or was never auto-started:
          // never touch another session's blockers.
          return { success: true, ended: false, reason: 'session-differs' };
        }
        const finished = new Promise<void>((resolve) => { autoExecEndWaiterRef.current = resolve; });
        setAutoExecFinishSessionId(active.id);
        setAutoExecFinishSignal((n) => n + 1);
        await Promise.race([finished, new Promise<void>((_, reject) => setTimeout(() => reject(new Error(tr("Scheduled session did not finish."))), 5000))]);
        return { success: true, ended: true };
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    return () => {
      stopStart();
      stopEnd();
    };
  }, [dataRef, isLoaded]);

  // ── Renderer-side scheduler fallback (browser/dev without the main-process
  // scheduler) ─────────────────────────────────────────────────────────────
  // Electron owns auto-execution through `onAutoExecStart/End`. When that IPC
  // is absent, this watchdog preserves the same promise: a planned block
  // starts its timer AND arms blocking the moment its time arrives, and ends
  // when the block ends. It reuses the exact policy module + guards.
  const fallbackStartedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    // Electron preload exposes this; a plain browser never does.
    if (typeof window.controlAPI?.onAutoExecStart === 'function') return; // main process owns it
    const tick = async () => {
      const data = dataRef.current;
      if (!getAutoExecSettings(data).enabled) return;
      const now = Date.now();
      let occs;
      try {
        occs = computeOccurrences(data, now);
      } catch {
        return;
      }
      if (activeSessionRef.current) return;
      for (const occ of occs) {
        if (fallbackStartedRef.current.has(occ.key)) continue;
        if (!dueActions(occ, undefined, now).includes('start')) continue;
        fallbackStartedRef.current.add(occ.key);
        const block = data.plans?.[occ.date]?.blocks.find((b) => b.id === occ.blockId);
        if (!block || block.status === 'completed' || blockKindOf(block) !== 'task') continue;
        const mode = data.modes.find((m) => m.id === block.modeId);
        if (!mode) continue;
        const task = taskForPlannerBlock(data.tasks, block);
        if (task?.completed || (block.taskId && !task)) continue;
        await startSessionRef.current(mode, task ? [task.id] : [], {
          ...scheduleOverrides(block), automatic: true, scheduledEndAt: occ.endAtMs,
        });
        break; // one start per tick, same as the main-process policy
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 30 * 1000);
    return () => window.clearInterval(id);
  }, [dataRef]);

  // Update live active session state
  const handleUpdateSessionState = useCallback((updated: ActiveSessionState) => {
    const current = activeSessionRef.current;
    if (current?.id !== updated.id) return;
    if (blockingLocked(current)) {
      updated = { ...updated, strictness: current.strictness, blockingOverride: true,
        blockingStrategy: current.blockingStrategy, blocklist: current.blocklist, blockedApps: current.blockedApps,
        allowlist: current.allowlist, allowedApps: current.allowedApps,
        websiteRestrictionMode: current.websiteRestrictionMode, appRestrictionMode: current.appRestrictionMode,
        allowBreakWebsites: current.allowBreakWebsites };
    }
    updated = trackProgress(current, updated, Date.now());
    setActiveSession(updated);
    activeSessionRef.current = updated;
    updateAndPersistData((prev) => ({
      ...prev,
      activeSession: updated,
    }));
  }, [updateAndPersistData]);

  // Credit a finished control cycle THE MOMENT it ends (not at session end):
  // tasks resume across sittings, so a cycle done must survive a later
  // cancel/quit. When this cycle completes the block that launched the run
  // (1-cycle planner events, or the final cycle of a multi-cycle block),
  // the block flips to done in the day planner too.
  const handleCycleCompleted = useCallback((taskId: string | null) => {
    const active = activeSessionRef.current;
    const coversWholeBlock =
      !!active && active.completedCyclesCount + 1 >= active.totalCycles;
    updateAndPersistData((prev) => {
      const next = creditTaskCycle(prev, taskId);
      return coversWholeBlock && active?.sourceBlockId && active.sourceBlockDate
        ? completePlannerBlock(next, active.sourceBlockId, active.sourceBlockDate)
        : next;
    });
  }, [updateAndPersistData]);

  // Finish session normally
  const handleFinishSession = useCallback(async (sessionSummary: ControlSession) => {
    if (finishingSessionRef.current || activeSessionRef.current?.id !== sessionSummary.id) return false;
    finishingSessionRef.current = true;
    try {
      // Drain timer and task writes before committing history and clearing the active session together.
      return await storage.afterPendingSaves(() => {
        const active = activeSessionRef.current;
        if (active?.id !== sessionSummary.id) return false;
        const keep = isWorthSaving(sessionSummary);
        const saved = commitWorkspaceUpdate(prev => {
          const completed = { ...finishScheduledPlannerSession(prev, active, sessionSummary), activeSession: null };
          return keep ? recordSession(completed, sessionSummary, active.taskDwellSeconds) : completed;
        });
        if (!saved) {
          setFailedSessionCompletion(sessionSummary);
          return false;
        }
        activeSessionRef.current = null;
        setActiveSession(null);
        setFailedSessionCompletion(null);
        if (keep) {
          const { plans, tasks } = dataRef.current;
          const blockId = blockForSession(plans[toLocalDateStr(new Date())]?.blocks ?? [], tasks, sessionSummary, active.sourceBlockId);
          setFinished({ session: sessionSummary, color: timerColor(active), share: shareAt(active, Date.now()), blockId });
          // Under the full timer, Focus makes way for the day the C flies back to.
          if (blockId) setView(view => view.tab === 'timer' ? { ...view, tab: 'tasks', enter: undefined } : view);
        } else setFinished(null);
        if (!keep) showNotice(tr("Under a minute of focus, so this session was not saved."));
        autoExecEndWaiterRef.current?.();
        autoExecEndWaiterRef.current = null;
        return true;
      });
    } finally {
      finishingSessionRef.current = false;
    }
  }, [commitWorkspaceUpdate, dataRef, showNotice]);

  // Cancel session — B-05: never silently drop real work. Sessions with
  // ≥60s of accumulated control are recorded as cancelled so History/Stats
  // agree with the timer; shorter ones are discarded as noise.
  const handleCancelSession = useCallback(() => {
    // Clearing activeSession drives the single declarative stop path.
    const active = activeSessionRef.current;
    setActiveSession(null);
    setFailedSessionCompletion(null);
    activeSessionRef.current = null;
    updateAndPersistData((prev) => {
      if (!active) return { ...prev, activeSession: null };
      const live = liveWorkRef.current;
      const seconds = Math.max(active.accumulatedWorkSeconds || 0, live.sessionId === active.id ? live.seconds : 0);
      const cancelled = unfinishedSession(active, prev.tasks, seconds, Date.now());
      if (isWorthSaving(cancelled)) return recordSession({ ...prev, activeSession: null }, cancelled, active.taskDwellSeconds);
      // S-17: explain the discard instead of silent loss.
      showNotice(tr("Under a minute of focus, so this session was not saved."));
      return { ...prev, activeSession: null };
    });
  }, [updateAndPersistData, showNotice]);

  // Immediate exit app (no time restriction)
  const handleConfirmLeave = async () => {
    try {
      handleCancelSession();
      // The main process performs the one authoritative teardown on quit.
      if (window.controlAPI?.confirmQuit) {
        await window.controlAPI.confirmQuit();
      } else {
        await blockerClient.stopSessionBlocking();
        setIsLeaveModalOpen(false);
      }
    } catch (err) {
      console.warn('Leave/exit failed:', err);
      if (window.controlAPI?.confirmQuit) {
        await window.controlAPI.confirmQuit();
      }
    }
  };

  const handleMinimizeToTray = async () => {
    try {
      if (window.controlAPI?.minimizeToTray) {
        await window.controlAPI.minimizeToTray();
      }
    } catch (err) {
      console.warn('Minimize to tray failed:', err);
    }
  };

  const refreshActiveModeRestrictions = (updatedModes: StudyMode[]) => {
    const active = activeSessionRef.current;
    const mode = active && updatedModes.find((item) => item.id === active.modeId);
    if (active && mode) {
      handleUpdateSessionState({
        ...active,
        blocklist: mode.blocklist,
        blockedApps: mode.blockedApps || [],
        allowlist: mode.allowlist || [],
        allowedApps: mode.allowedApps || [],
        websiteRestrictionMode: mode.websiteRestrictionMode || 'blocklist',
        appRestrictionMode: mode.appRestrictionMode || 'blocklist',
        blockingStrategy: mode.blockingStrategy,
        allowBreakWebsites: mode.allowBreakWebsites !== false,
      });
    }
  };

  const handleSaveModes = (updatedModes: StudyMode[]) => {
    change((prev) => ({ ...prev, modes: updatedModes }));
    refreshActiveModeRestrictions(updatedModes);
  };

  const handleEditMode = (id: string, patch: Partial<StudyMode>, key?: string) => {
    if (!change(prev => ({ ...prev, modes: prev.modes.map(mode => mode.id === id ? { ...mode, ...patch } : mode) }), key)) return;
    refreshActiveModeRestrictions(dataRef.current.modes);
  };

  const handleSaveModeFolders = (modeFolders: ModeFolder[], key?: string) => {
    change((prev) => ({ ...prev, modeFolders }), key);
  };

  const showDeletedFolder = (step: Step) => {
    if (!step) return;
    const kept = new Set([...step.after.modeFolders ?? [], ...step.after.noteFolders ?? []].map(folder => folder.id));
    const gone = [...step.before.modeFolders ?? [], ...step.before.noteFolders ?? []].find(folder => !kept.has(folder.id));
    if (gone) showDeleted(language === 'ru' ? `Папка «${gone.name}» удалена` : `Deleted the folder “${gone.name}”`, step);
  };

  const handleDeleteMode = (id: string) => {
    const mode = dataRef.current.modes.find(item => item.id === id);
    const used = modeUsage(dataRef.current, id);
    const step = change((prev) => deleteMode(prev, id));
    if (!mode || !step) return;
    const fallback = dataRef.current.modes.find(item => item.id === dataRef.current.settings.defaultModeId)?.name;
    showDeleted(language === 'ru' ? `Режим «${mode.name}» удалён${used.length ? `. Его задачи теперь в режиме «${fallback}»` : ''}`
      : `Deleted “${mode.name}”${used.length ? `. ${used.join(' and ')} now use “${fallback}”` : ''}`, step);
  };

  /** What was in the folder stays, without one. */
  const outOf = <T extends { folderId?: string }>(items: T[], id: string) => items.map(item => item.folderId === id ? { ...item, folderId: undefined } : item);
  const handleDeleteModeFolder = (id: string) => showDeletedFolder(change(prev => ({
    ...prev, modes: outOf(prev.modes, id), modeFolders: prev.modeFolders?.filter(folder => folder.id !== id),
  })));
  const handleDeleteNoteFolder = (id: string) => showDeletedFolder(change(prev => ({
    ...prev, notes: outOf(prev.notes ?? [], id), noteFolders: prev.noteFolders?.filter(folder => folder.id !== id),
  })));

  /** Also makes the note when it is new, or was deleted from outside while somebody wrote in it. */
  const handleSaveNote = (id: string, patch: Partial<Note>) => {
    const now = new Date().toISOString();
    change(prev => {
      const notes = prev.notes ?? [];
      return { ...prev, notes: notes.some(note => note.id === id)
        ? notes.map(note => note.id === id ? { ...note, ...patch, ...(patch.content === undefined ? {} : { updatedAt: now }) } : note)
        : [...notes, { content: '', createdAt: now, ...patch, id, updatedAt: now }] };
    }, patch.content === undefined ? undefined : `note-${id}`);
  };

  const handleSaveNoteFolders = (noteFolders: NoteFolder[], key?: string) => {
    change((prev) => ({ ...prev, noteFolders }), key);
  };

  const handleSavePlan = (date: string, plan: DayPlan, options?: PlannerSaveOptions) => {
    const step = change((prev) => savePlan(prev, date, plan, options, googleStatus), options?.undoKey);
    syncToObsidianIfEnabled();
    const kept = new Set(plan.blocks.map(block => block.id));
    const gone = options?.baseBlocks?.filter(block => !kept.has(block.id)) ?? [];
    // A block moved to another day leaves the first one too, but it is not gone.
    if (gone.length === 1 && !Object.values(dataRef.current.plans).some(item => item.blocks.some(block => block.id === gone[0].id))) {
      showDeleted(language === 'ru' ? `Удалено из плана: «${stripDateSuffix(gone[0].modeName)}»` : `Took “${stripDateSuffix(gone[0].modeName)}” off the calendar`, step);
    }
  };

  const handleSaveSettings = (settings: UserSettings) => {
    if (blockingLocked(activeSessionRef.current) && settings.blockingEnabled === false) {
      settings = { ...settings, blockingEnabled: true };
    }
    updateAndPersistData((prev) => ({ ...prev, settings }));
    plannerMd.setVaultPath(settings.obsidian?.vaultPath || '');
  };

  const handleToggleSound = () => {
    const settings = dataRef.current.settings;
    handleSaveSettings({ ...settings, soundEnabled: settings.soundEnabled === false });
  };

  // The random installation ID is created in the main process only when the
  // user opts in, then persisted through the same settings save path.
  const handleEnableTelemetry = (enabled: boolean) => {
    const toggle = ++telemetryToggleRef.current;
    if (!enabled) {
      handleSaveSettings({ ...dataRef.current.settings, feedbackTelemetryConsent: false });
      return;
    }
    const api = window.controlAPI;
    if (!api?.getInstallationId) return;
    void api.getInstallationId().then((id) => {
      if (toggle !== telemetryToggleRef.current) return;
      if (!id || !INSTALLATION_ID_PATTERN.test(id)) return;
      handleSaveSettings({
        ...dataRef.current.settings,
        feedbackTelemetryConsent: true,
        installationId: id,
      });
    }).catch(() => undefined);
  };

  const handleDeleteSession = (sessionId: string) => {
    const session = dataRef.current.sessions.find(item => item.id === sessionId);
    if (!session) return;
    const step = change(prev => removeSessions(prev, item => item.id === sessionId));
    showDeleted(language === 'ru' ? `Сеанс удалён: ${formatDayTime(session.startTime)}` : `Deleted the ${formatDayTime(session.startTime)} session`, step);
  };

  const handleClearAllSessions = () => {
    const count = dataRef.current.sessions.length;
    const step = change(prev => removeSessions(prev, () => true));
    showDeleted(language === 'ru' ? `Удалено сеансов: ${count}` : `Deleted ${count} session${count === 1 ? '' : 's'}`, step);
  };

  const handleExportBackup = () => {
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `control-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = async (file: File) => {
    const sessionRunning = () => activeSessionRef.current || startInFlightRef.current || finishingSessionRef.current;
    const finishFirst = tr("Finish your focus session before restoring a backup. Nothing was changed.");
    if (sessionRunning()) return alert(finishFirst);
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      return alert(tr("This file could not be read as a backup. Nothing was changed."));
    }
    const result = await storage.afterPendingSaves((): 'done' | 'busy' | 'invalid' | 'cancelled' | 'failed' => {
      if (sessionRunning()) return 'busy';
      const next = prepareBackup(raw, dataRef.current);
      if (!next || !storage.restoreBackup(next, false)) return 'invalid';
      if (!confirm(restoreQuestion(dataRef.current, next, file))) return 'cancelled';
      return restoreWorkspace(next) ? 'done' : 'failed';
    });
    if (result === 'busy') alert(finishFirst);
    if (result === 'invalid') alert(tr("This is not a valid Control backup. Nothing was changed."));
    if (result === 'failed') alert(tr("Control could not restore this backup, so your current data was kept. If Google is syncing, try again in a moment."));
    if (result !== 'done') return;
    forget();
    setFinished(null);
    showNotice(tr("Backup restored. Your previous data is in the safety copies folder."));
  };

  const handleDeleteNote = (noteId: string) => {
    if (!dataRef.current.notes?.some(note => note.id === noteId)) return;
    showDeleted(tr("Note deleted"), change(prev => ({ ...prev, notes: (prev.notes ?? []).filter(note => note.id !== noteId) })));
  };

  /** False when the text being typed should answer instead. */
  const handleUndo = useEffectEvent((again: boolean, target: HTMLElement): boolean => {
    // In a field with text in it, the keys take back typing. A dialog keeps its own changes.
    const typing = target.isContentEditable || target.tagName === 'TEXTAREA' ||
      (target.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes((target as HTMLInputElement).type));
    if ((typing && (target.isContentEditable || (target as HTMLInputElement).value)) || document.querySelector('[role="dialog"]')) return false;
    const step = again ? redo() : undo();
    if (!step) return true;
    const name = stripDateSuffix(changedItem(step.before, step.after));
    showNotice(`${again ? tr("Redone") : tr("Undone")}${name ? `: ${name}` : ''}`);
    return true;
  });

  const startFocus = (minutes: number, taskId: string | null | undefined, mode: StudyMode) => {
    const { sessionStrictness, quickFocusBlocking, blockingEnabled } = dataRef.current.settings;
    void handleStartSession(mode, taskId ? [taskId] : [], {
      ...(taskId ? {} : { workMins: minutes, cycles: 1 }), mustBlock: true,
      blockingOverride: (sessionStrictness ?? DEFAULT_STRICTNESS) === 'open' ? quickFocusBlocking ?? blockingEnabled : undefined,
    });
  };

  const handleMenuCommand = useEffectEvent((command: MenuCommand) => {
    if (command === 'undo' || command === 'redo') {
      if (!handleUndo(command === 'redo', (document.activeElement ?? document.body) as HTMLElement)) {
        // A note keeps its own history and answers this itself.
        const asked = new InputEvent('beforeinput', { inputType: command === 'redo' ? 'historyRedo' : 'historyUndo', bubbles: true, cancelable: true });
        if (document.activeElement?.dispatchEvent(asked)) document.execCommand(command);
      }
      return;
    }
    if (!isLoaded || feedbackOpen || isLeaveModalOpen) return;
    setIsCommandPaletteOpen(command === 'search');
    switch (command) {
      case 'search': break;
      case 'newTask': selectTab('tasks'); setTaskCommand('write'); break;
      case 'newNote': selectTab('notes'); setNoteRequest({ noteId: null }); break;
      case 'planDay': selectTab('tasks'); setTaskCommand('plan'); break;
      case 'startOrPause': {
        const mode = resolveMode(dataRef.current);
        startFocus(resolveTaskWorkMinutes(null, dataRef.current.settings.quickFocusMinutes, mode.workDuration), null, mode);
        break;
      }
      default: selectTab(command);
    }
  });
  useEffect(() => window.controlAPI?.onMenuCommand?.(command => handleMenuCommand(command)), []);

  // Fetch the other pages once the first one is up, so none of them loads during a swipe.
  useEffect(() => {
    if (!isLoaded) return;
    const idle = window.requestIdleCallback(() => {
      void import('./components/PlannerView');
      void import('./components/NotesView');
      void import('./components/HistoryView');
    }, { timeout: 2000 });
    return () => window.cancelIdleCallback(idle);
  }, [isLoaded]);

  // Global Keyboard Shortcuts (Cmd+Z, Cmd+K for Command Palette & Cmd+1-6 for Sections)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Toggle Command Palette with Cmd+K / Ctrl+K
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }

      // By key position too, because a Russian layout sends another letter.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key.toLowerCase() === 'z' || (e.code === 'KeyZ' && !/^[a-z]$/i.test(e.key)))) {
        if (handleUndo(e.shiftKey, e.target as HTMLElement)) e.preventDefault();
        return;
      }

      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
        const tab = tabForShortcut(e.key);
        if (tab) {
          e.preventDefault();
          selectTab(tab);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectTab]);

  const pageOf = (tab: NavTab) => tab === 'launcher' ? 'tasks' : tab;
  const timerOpen = timer.open && !!(activeSession || finished);
  const besidePages = useSectionSwipe(activeTab, pageOf, (tab) => {
    setIsCommandPaletteOpen(false);
    // Settings lies beside no other page, so a swipe there only goes back.
    if (activeTab === 'settings') closeSettings();
    else setActiveTab(tab, { kind: 'swipe' });
  }, isLoaded && !timerOpen && !feedbackOpen && !isLeaveModalOpen);

  if (loadFailure && !isLoaded) return <RecoveryScreen health={loadFailure} onReload={reloadWorkspace} />;
  if (!isLoaded) return <WorkspaceLoading />;

  const focusMode = resolveMode(data);
  const focusMinutes = resolveTaskWorkMinutes(null, data.settings.quickFocusMinutes, focusMode.workDuration);
  const focusBlocking = data.settings.quickFocusBlocking ?? data.settings.blockingEnabled;

  const startTask = (task: TaskItem, presetOverride?: StudyMode) => {
    // Only one session can run, so show that one.
    if (activeSessionRef.current) return setTimerOpen(true);
    void handleStartSession(presetOverride ?? modeFor([task.modeId], data.modes, focusMode), [task.id]);
  };

  const notesViewProps = {
    notes: data.notes || [],
    noteFolders: data.noteFolders || [],
    modes: data.modes,
    obsidianConfig: data.settings.obsidian,
    onSaveNote: handleSaveNote,
    onDeleteNote: handleDeleteNote,
    onSaveFolders: handleSaveNoteFolders,
    onDeleteFolder: handleDeleteNoteFolder,
    theme,
    request: noteRequest,
    onRequestHandled: () => setNoteRequest(null),
  };

  const shell = (
    <div
      data-theme-mode={currentTheme.isDark ? 'dark' : 'light'}
      className="control-shell flex flex-col h-screen overflow-hidden transition-colors duration-300 relative"
      style={{
        backgroundColor: currentTheme.bgPrimary,
        color: currentTheme.textPrimary,
        '--control-canvas': currentTheme.bgPrimary,
        '--control-surface': currentTheme.bgCard,
        '--control-border': currentTheme.border,
        '--control-secondary': currentTheme.textSecondary,
        '--control-accent-hover': currentTheme.accentHover,
        '--control-danger': currentTheme.danger,
        colorScheme: currentTheme.isDark ? 'dark' : 'light',
        '--control-accent': currentTheme.accent,
        '--control-on-accent': currentTheme.accentText,
      } as React.CSSProperties}
    >
      <Header
        activeTab={activeTab}
        onSelectTab={(tab) => selectTab(tab)}
        activeSession={activeSession}
        onOpenSettings={() => activeTab === 'settings' ? closeSettings() : selectTab('settings')}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        isDark={currentTheme.isDark}
        onToggleColorMode={() => updateAndPersistData((current) => ({
          ...current,
          settings: { ...current.settings, theme: currentTheme.isDark ? 'light' : 'dark', followSystemTheme: false },
        }))}
        onOpenReport={() => setFeedbackOpen(true)}
        inert={timerOpen}
      />

      <StorageBanner
        theme={currentTheme}
        massDeletion={googleStatus.lastErrorCode === 'mass_deletion' ? googleStatus.lastError : undefined}
        onRetry={() => void storage.retrySave(dataRef.current)}
        onSaveCopy={handleExportBackup}
        onOpenModes={() => { setOpenModeId(undefined); selectTab('modes'); }}
        onReload={reloadWorkspace}
      />

      {/* Main Content Workspace */}
      <main inert={timerOpen} data-section={activeTab === 'launcher' ? 'tasks' : activeTab} className="control-workspace flex-1 flex flex-col overflow-hidden relative z-10 min-w-0 min-h-0">
        <Suspense fallback={<WorkspaceLoading />}>
        <PageStage page={pageOf(activeTab)} beside={besidePages}
          enter={enter}>{page => <>
        {/* Tab 1: Tasks & Control Studio (The Main View!) */}
        {page === 'tasks' && (
          <TasksView
            tasks={data.tasks}
            taskNavigation={taskNavigation}
            modes={data.modes}
            modeFolders={data.modeFolders}
            sessions={data.sessions}
            googleTasks={googleStatus.tasks}
            onAddTask={handleAddTask}
            onEditTask={handleEditTask}
            onScheduleTask={handleScheduleTask}
            onFindTime={handleFindTime}
            onNoRoom={() => showNotice(tr("No free time left that day."))}
            onTakeOffCalendar={handleTakeOffCalendar}
            onDeleteTask={handleDeleteTask}
            onReorderTasks={handleReorderTasks}
            onClearCompletedTasks={handleClearCompletedTasks}
            onStartControlWithTask={startTask}
            isStartingSession={isStartingSession}
            onOpenPlanner={(taskId) => { setPlannerDate(null); setPlannerTaskId(taskId || null); selectTab('planner'); }}
            onPlanDay={handlePlanDay}
            plans={data.plans}
            onSavePlan={handleSavePlan}
            obsidianConfig={data.settings.obsidian}
            onObsidianSynced={handleObsidianSynced}
          />
        )}

        {/* Tab 2: Focus */}
        {page === 'timer' && (
            <FocusLauncher
              minutes={focusMinutes}
              blocking={focusBlocking}
              blockingEnabled={data.settings.blockingEnabled !== false}
              mode={focusMode}
              tasks={data.tasks}
              modes={data.modes}
              theme={theme}
              onChooseMode={(id) => handleSaveSettings({ ...dataRef.current.settings, defaultModeId: id })}
              starting={isStartingSession}
              onMinutes={(minutes) => handleSaveSettings({ ...dataRef.current.settings, quickFocusMinutes: minutes })}
              onBlocking={(blocking) => handleSaveSettings({ ...dataRef.current.settings, quickFocusBlocking: blocking })}
              strictness={data.settings.sessionStrictness ?? DEFAULT_STRICTNESS}
              onStrictness={(sessionStrictness) => handleSaveSettings({ ...dataRef.current.settings, sessionStrictness })}
              onStart={startFocus}
              onOpenModes={(id) => { setOpenModeId(id); selectTab('modes'); }}
              onOpenTimer={activeSession ? () => setTimerOpen(true) : undefined}
            />
          )}

        {/* Tab 4: Day Planner & Smart Calendar */}
        {page === 'planner' && (
          <PlannerView
            initialDate={plannerDate}
            onInitialDateHandled={() => setPlannerDate(null)}
            initialTaskId={plannerTaskId}
            onInitialTaskHandled={() => setPlannerTaskId(null)}
            modes={data.modes}
            modeFolders={data.modeFolders}
            sessions={data.sessions}
            plans={data.plans}
            tasks={data.tasks}
            onSavePlan={handleSavePlan}
            onEditTask={handleEditTask}
            onScheduleTask={handleScheduleTask}
            onFindTime={handleFindTime}
            onNoRoom={() => showNotice(tr("No free time left that day."))}
            onTakeOffCalendar={handleTakeOffCalendar}
            onDeleteTask={handleDeleteTask}
            onStartControlWithTask={startTask}
            onOpenCalendarSettings={() => selectTab('settings', undefined, 'calendar')}
            onStartBlockInTimer={(block) => {
              const current = dataRef.current;
              const latestBlock = current.plans[block.date]?.blocks.find(item => item.id === block.id);
              if (!latestBlock || latestBlock.status === 'completed' || blockKindOf(latestBlock) !== 'task') return;
              const task = taskForPlannerBlock(current.tasks, latestBlock);
              if (task?.completed || (latestBlock.taskId && !task)) return;
              void handleStartSession(modeFor([latestBlock.modeId, task?.modeId], current.modes, focusMode),
                task ? [task.id] : [], scheduleOverrides(latestBlock));
            }}
            theme={theme}
          />
        )}

        {/* Tab 5: Custom Study Modes Manager */}
        {page === 'modes' && (
          <ModesManager
            modes={data.modes}
            modeFolders={data.modeFolders || []}
            openId={openModeId}
            defaultModeId={focusMode.id}
            activeModeId={activeSession?.modeId}
            onEditMode={handleEditMode}
            onAddMode={(mode) => { change(prev => ({ ...prev, modes: [...prev.modes, mode] })); }}
            onDeleteMode={handleDeleteMode}
            onSaveFolders={handleSaveModeFolders}
            onDeleteFolder={handleDeleteModeFolder}
            onSelectMode={(id) => {
              handleSaveSettings({ ...dataRef.current.settings, defaultModeId: id });
              setActiveTab('timer');
            }}
            onBackToLauncher={() => setActiveTab('timer')}
          />
        )}

        {/* Tab 6: Control History & Analytics */}
        {page === 'history' && (
          <HistoryView
            sessions={data.sessions}
            tasks={data.tasks}
            modes={data.modes}
            dailyGoalMinutes={data.settings.dailyGoalMinutes}
            activitySamples={data.activitySamples}
            onChangeDailyGoal={(minutes) => handleSaveSettings({ ...data.settings, dailyGoalMinutes: minutes })}
            distractions={data.distractions}
            onSaveModes={handleSaveModes}
            onDeleteSession={handleDeleteSession}
            onClearAllSessions={handleClearAllSessions}
            theme={theme}
          />
        )}

        {/* Settings */}
        {page === 'settings' && (
          <SettingsView
            settings={data.settings}
            modes={data.modes}
            tasks={data.tasks}
            onSaveSettings={handleSaveSettings}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onCopyRestored={reloadWorkspace}
            onBack={closeSettings}
            group={group}
            onEnableTelemetry={handleEnableTelemetry}
            theme={theme}
            focusSessionActive={activeSession !== null}
            blockingLocked={blockingLocked(activeSessionRef.current)}
          />
        )}

        {/* Notes */}
        {page === 'notes' && <NotesView {...notesViewProps} />}
        </>}</PageStage>
        </Suspense>
      </main>

      {/* The timer stays mounted while other pages show, so phases, blocking and
          the scheduled end never depend on what is on screen. */}
      {activeSession ? (
        <ActiveSessionView
          key={activeSession.id}
          sessionState={activeSession}
          allTasks={data.tasks}
          modes={data.modes}
          blockingActive={sessionBlockingActive}
          blockingError={sessionBlockingError}
          open={timerOpen}
          origin={timer.origin}
          onOpenChange={setTimerOpen}
          onSwitchModeForRemaining={(modeId) => {
            const m = data.modes.find((x) => x.id === modeId);
            if (!m || !activeSessionRef.current) return;
            handleUpdateSessionState({
              ...activeSessionRef.current,
              modeId: m.id,
              modeName: m.name,
              modeIcon: m.icon || 'Shield',
              modeColor: m.color || '#38bdf8',
              blocklist: m.blocklist,
              blockedApps: m.blockedApps || [],
              allowlist: m.allowlist || [],
              allowedApps: m.allowedApps || [],
              websiteRestrictionMode: m.websiteRestrictionMode || 'blocklist',
              appRestrictionMode: m.appRestrictionMode || 'blocklist',
              blockingStrategy: m.blockingStrategy,
              countTowardStats: m.countTowardStats ?? true,
              allowBreakWebsites: m.allowBreakWebsites !== false,
            });
          }}
          onUpdateSessionState={handleUpdateSessionState}
          onUpdateTask={handleUpdateTask}
          onCycleCompleted={handleCycleCompleted}
          onAddTask={handleAddTask}
          onAddQueueTask={handleAddQueueTask}
          onAddExistingTaskToQueue={handleAddExistingTaskToQueue}
          onFinishSession={handleFinishSession}
          onRetryCompletion={failedSessionCompletion?.id === activeSession.id
            ? () => { void handleFinishSession(failedSessionCompletion); }
            : undefined}
          onCancelSession={handleCancelSession}
          onRequestLeave={() => setIsLeaveModalOpen(true)}
          theme={theme}
          settings={data.settings}
          onToggleSound={handleToggleSound}
          onWorkSeconds={handleWorkSeconds}
          externalFinishSignal={autoExecFinishSignal}
          externalFinishSessionId={autoExecFinishSessionId}
        />
      ) : finished && (
        <SessionCompletionView
          key={finished.session.id}
          {...finished}
          openTask={data.tasks.find(task => !task.completed && finished.session.taskIds?.includes(task.id))}
          open={timerOpen}
          onOpenChange={setTimerOpen}
          onFinishTask={(task) => handleEditTask(task.id, { completed: true, completedAt: new Date().toISOString() })}
          onViewHistory={() => { setFinished(null); selectTab('history'); }}
          onClose={() => { setFinished(null); setTimerOpen(false); }}
        />
      )}

      {/* Omni Spotlight Command Palette (Cmd+K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onSelectTab={(tab) => selectTab(tab)}
        modes={data.modes}
        tasks={data.tasks}
        notes={data.notes}
        plans={data.plans}
        theme={theme}
        focusMinutes={focusMinutes}
        onStartSession={(mode) => void handleStartSession(mode, [], { workMins: focusMinutes, cycles: 1 })}
        onStartTask={startTask}
        onOpenTask={(task) => { selectTab('tasks'); setTaskNavigation({ taskId: task.id }); }}
        onOpenNote={(noteId) => { selectTab('notes'); setNoteRequest({ noteId }); }}
        onOpenEvent={(block) => { setPlannerTaskId(null); setPlannerDate(block.date); selectTab('planner'); revealBlock(block.id); }}
        onAddTask={(title, options) => {
          const task = handleAddTask(title, options);
          showNotice(language === 'ru' ? `Добавлено в задачи: «${task.title}»` : `Added “${task.title}” to Tasks`);
        }}
      />

      {notice && <NoticeToast notice={notice} theme={currentTheme} onClose={closeNotice} />}

      {/* Instant Control Exit / Reflection Modal */}
      <LeaveLockModal
        isOpen={isLeaveModalOpen}
        onClose={() => setIsLeaveModalOpen(false)}
        onConfirmLeave={handleConfirmLeave}
        onMinimizeToTray={handleMinimizeToTray}
        theme={theme}
        activeSessionName={activeSession?.modeName}
      />

      {/* Feedback composer (toolbar or Help menu) */}
      <FeedbackComposer
        isOpen={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        theme={theme}
        installationId={data.settings.installationId}
      />
    </div>
  );
  return <ReducedMotionContext value={!!data.settings.reducedMotion}>{shell}</ReducedMotionContext>;
};

export default App;
