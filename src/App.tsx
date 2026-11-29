import React, { Suspense, useState, useEffect, useCallback, useRef } from 'react';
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
import { INITIAL_APP_DATA } from './services/defaultData';
import { storage } from './services/storage';
import { mutateSpazioTasks, spazioFailure, spazioRevision, spazioSuccess, spazioTaskList } from './services/spazioTasks';
import type { SpazioDataChange, SpazioDispatch, SpazioReply } from './types/spazio';
import { THEMES } from './styles/themes';
import { normalizeThemeId } from './services/themeId';
import { Header, NavTab } from './components/Header';
import { TasksView } from './components/TasksView';
import { ActiveSessionView } from './components/ActiveSessionView';
import { SessionCompletionView } from './components/SessionCompletionView';
import { LeaveLockModal } from './components/LeaveLockModal';
import { CommandPalette } from './components/CommandPalette';
import { Onboarding } from './components/Onboarding';
import { completeOnboardingSettings } from './features/onboarding/completion';
import { useSessionBlocking } from './features/session/useSessionBlocking';
import { buildSessionBlockingRequest } from './features/session/sessionBlocking';
import { blockerClient } from './services/blockerClient';
import { obsidianService, mergeImportedTasks } from './services/obsidian';
import { plannerMd } from './services/plannerMarkdown';
import { allocateSessionMinutes } from './services/progress';
import { stripDateSuffix } from './services/taskTitles';
import { clampCycles, resolveSessionCycles, sessionWallMinutes, resolveTaskWorkMinutes, resolveTaskBreakMinutes, DEFAULT_CYCLES, LONG_SESSION_CONFIRM_WALL_MINS } from './services/sessionFlow';
import { computeOccurrences, dueActions, getAutoExecSettings } from './services/autoExecPolicy';
import { blockKindOf, blockMirrorsTask } from './services/scheduleBlockKind';
import { applyMutationsToData, googleSync, useGoogleSyncStatus } from './services/googleSync';
import { applyGoogleTaskChanges, deleteTasksFromData, queueTaskCalendarDeletions, saveTaskWithPlannerLink, taskDestinationForList } from './services/googleTaskData';
import type { PlannerSaveOptions } from './features/planner/usePlannerBlocks';
import { FocusLauncher } from './components/FocusLauncher';
import { FeedbackComposer } from './components/FeedbackComposer';
import { INSTALLATION_ID_PATTERN } from './services/feedbackComposer';
import { useModalFocus } from './hooks/useModalFocus';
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
  <div className="flex-1 grid place-items-center text-sm text-slate-400">Loading workspace…</div>
);

function resolveMode(data: ControlAppData): StudyMode {
  return data.modes.find((mode) => mode.id === data.settings.defaultModeId) ??
    data.modes[0] ?? INITIAL_APP_DATA.modes[0];
}

function scheduleOverrides(block: ScheduleBlock) {
  return {
    workMins: block.workDuration,
    breakMins: block.breakDuration,
    cycles: block.cycleIndex != null ? 1 : block.cycles,
    blockingOverride: block.controlMode,
    sourceBlock: { id: block.id, date: block.date },
  };
}

export const App: React.FC = () => {
  const [data, setData] = useState<ControlAppData>(INITIAL_APP_DATA);
  const dataRef = useRef<ControlAppData>(INITIAL_APP_DATA);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isIntroductionOpen, setIsIntroductionOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /** Guards the once-per-day anonymous ping across StrictMode effect replays. */
  const telemetrySentRef = useRef(false);
  /** Discards a stale opt-in if the user toggles again while the ID is generated. */
  const telemetryToggleRef = useRef(0);
  const needsOnboarding = data.settings.setupCompleted === false;
  const showOnboarding = needsOnboarding || isIntroductionOpen;
  const [activeTab, setActiveTab] = useState<NavTab>('timer');
  const [taskNavigation, setTaskNavigation] = useState<{ taskId: string } | null>(null);
  const [plannerTaskId, setPlannerTaskId] = useState<string | null>(null);
  const [preferencesSection, setPreferencesSection] = useState<'settings' | 'appearance' | 'obsidian' | 'calendar' | null>(null);
  useEffect(() => {
    if (!preferencesSection) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setPreferencesSection(null); };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [preferencesSection]);
  const preferencesRef = useModalFocus(!!preferencesSection);
  const theme = data.settings.theme;

  // Active Session state & Completed Session state
  const [activeSession, setActiveSession] = useState<ActiveSessionState | null>(null);
  const [completedSessionSummary, setCompletedSessionSummary] = useState<ControlSession | null>(null);
  const [isStartingSession, setIsStartingSession] = useState<boolean>(false);
  const activeSessionRef = useRef<ActiveSessionState | null>(null);
  const startInFlightRef = useRef(false);
  const purposeRequestInFlightRef = useRef<string | null>(null);

  // 30-Second Lock-in Leave Modal state
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState<boolean>(false);

  // Command Palette state
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);
  // Initial Load from Storage / IPC
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const stored = await storage.loadData();
      if (cancelled) return;
      dataRef.current = stored;
      setData(stored);
      plannerMd.setVaultPath(stored.settings.obsidian?.vaultPath || '');


      // Check if there is an active session from persistence
      if (stored.activeSession) {
        const active = stored.activeSession;
        const now = Date.now();
        // B-04: freeze elapsed while paused — a paused session must not be
        // aged out by wall time between pauseStartedAt and relaunch.
        const effectiveNow = active.isPaused && active.pauseStartedAt
          ? active.pauseStartedAt
          : now;
        const elapsed = active.phaseStartTime <= 0
          ? 0
          : Math.floor((effectiveNow - active.phaseStartTime - active.totalPauseSecondsThisPhase * 1000) / 1000);

        if (elapsed < active.phaseDurationSeconds) {
          activeSessionRef.current = active;
          setActiveSession(active);
          setActiveTab('timer');
          // Blocking is reconciled by the main process on startup and then by
          // the declarative session effect below. No renderer-owned start here.
        } else {
          // S-07: expired-on-restart is real work, not silent loss — record it.
          const acc = active.accumulatedWorkSeconds || 0;
          const sessions = [...stored.sessions];
          if (acc >= 60) {
            sessions.unshift({
              id: active.id,
              modeId: active.modeId,
              modeName: active.modeName,
              modeIcon: active.modeIcon,
              isChillMode: !!active.isChillMode,
              startTime: active.startedAt,
              endTime: new Date().toISOString(),
              plannedWorkMinutes: active.totalCycles * active.workDurationMins,
              actualWorkMinutes: Math.max(1, Math.round(acc / 60)),
              plannedCycles: active.totalCycles,
              completedCycles: active.completedCyclesCount || 0,
              status: 'cancelled',
              countTowardStats: active.countTowardStats,
              tasksTotal: active.taskIds.length,
              tasksCompleted: (active.completedTaskIds || []).length,
              taskIds: [...active.taskIds],
              finishedEarly: true,
              skipReason: 'app-restarted',
            });
          }
          const updated = { ...stored, activeSession: null, sessions };
          dataRef.current = updated;
          setData(updated);
          storage.saveData(updated);
        }
      }

      setIsLoaded(true);
    };
    void load();
    return () => { cancelled = true; };
  }, []);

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
    const reduced = !!dataRef.current.settings.reducedMotion;
    const dyslexic = !!dataRef.current.settings.dyslexicFont;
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

  useEffect(() => window.controlAPI?.onViewIntroduction?.(() => setIsIntroductionOpen(true)), []);
  useEffect(() => window.controlAPI?.onOpenFeedback?.(() => setFeedbackOpen(true)), []);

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
  });

  // Save changes to storage safely without stale closures
  const updateAndPersistData = useCallback(
    (updater: ControlAppData | ((prev: ControlAppData) => ControlAppData)) => {
      const next = typeof updater === 'function' ? updater(dataRef.current) : updater;
      if (next === dataRef.current) return;
      const previous = dataRef.current;
      const durable = next.googleTaskDeletions !== previous.googleTaskDeletions ||
        next.googleTaskCalendarDeletions !== previous.googleTaskCalendarDeletions ||
        (next.tasks !== previous.tasks && next.tasks.some(task => task.googleTask));
      dataRef.current = next;
      setData(next);
      void storage.saveData(next, durable);
    },
    []
  );

  useEffect(() => {
    if (import.meta.env.MODE !== 'website-demo' || !isLoaded) return;

    const applyDemoTheme = () => {
      const theme = document.documentElement.dataset.controlDemoTheme;
      if (theme !== 'soft_paper' && theme !== 'mocha') return;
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
    data.settings.lastTelemetryDate, updateAndPersistData]);

  const commitSpazioData = useCallback((change: SpazioDataChange) => {
    const next = { ...dataRef.current, ...change };
    if (!storage.saveSpazioData(next, change)) return false;
    dataRef.current = next;
    setData(next);
    return true;
  }, []);

  const persistData = (updated: ControlAppData) => {
    updateAndPersistData(updated);
  };

  // ── Google Calendar two-way sync ─────────────────────────────────────────
  const googleStatus = useGoogleSyncStatus();

  // ── Automatic time tracking + distraction autopsy (main → renderer) ─────
  // Samples and kill events arrive here; the renderer owns caps/retention and
  // attaches the active session's mode to distraction events.
  useEffect(() => {
    const api = window.controlAPI;
    if (!api?.onActivitySample || !api?.onDistractionBlocked) return;
    const stopSamples = api.onActivitySample((sample) => {
      if (!sample || typeof sample.t !== 'number' || !sample.app) return;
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

  // Start activity tracking automatically once data is loaded.
  useEffect(() => {
    if (!isLoaded) return;
    window.controlAPI?.setActivityTrackingEnabled(true).catch(() => undefined);
  }, [isLoaded]);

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
    if (!api?.onCompanionCommand) return;
    return api.onCompanionCommand((command: CompanionCommand) => {
      if (!command || !command.note) return;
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
          return { ...prev, notes: [...notes, note].slice(-2000) };
        });
      } else if (command.action === 'note.delete' && command.note.id) {
        updateAndPersistData((prev) => ({
          ...prev,
          notes: (prev.notes || []).filter((note) => note.id !== command.note!.id),
        }));
      }
      api.acknowledgeCompanionCommand(command.id).catch(() => undefined);
    });
  }, [updateAndPersistData]);

  useEffect(() => {
    const api = window.controlAPI?.googleCalendar;
    if (!api || !isLoaded) return;

    const stopInit = googleSync.init();

    // Main process asks the renderer to fold remote changes into app data.
    // The sync engine only advances its sync token after this resolves.
    const stopApply = googleSync.registerApplyHandler((mutations) => storage.afterPendingSaves(() => {
      const previous = dataRef.current;
      const tasksApplied = applyGoogleTaskChanges(previous, mutations);
      if (!tasksApplied) return { success: false, error: 'Tasks changed while syncing. Control will retry.' };
      const next = applyMutationsToData(tasksApplied, mutations);
      if (next !== previous) {
        if (!storage.saveGoogleData(next, mutations.requestId)) return { success: false, error: 'Could not save incoming Google changes.' };
        dataRef.current = next;
        setData(next);
      }
      return { success: true };
    }));

    const handleOnline = () => {
      api.notifyOnline().catch(() => undefined);
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
      stopApply();
      stopInit();
    };
  }, [isLoaded]);

  // Mirror connection flags into settings.googleCalendar so backups carry them.
  // lastSyncedAt is deliberately NOT mirrored: every sync updates it, which
  // would re-save on every status push and schedule syncs in a loop.
  useEffect(() => {
    if (!googleStatus.available || !googleStatus.connected) {
      const cur = dataRef.current.settings.googleCalendar;
      if (cur.connected) {
        updateAndPersistData((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            googleCalendar: { ...prev.settings.googleCalendar, connected: false },
          },
        }));
      }
      return;
    }
    const cur = dataRef.current.settings.googleCalendar;
    const nextEmail = googleStatus.userEmail ?? cur.userEmail;
    if (cur.connected && (cur.userEmail ?? undefined) === (nextEmail ?? undefined)) return;
    updateAndPersistData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        googleCalendar: {
          ...prev.settings.googleCalendar,
          connected: true,
          ...(nextEmail ? { userEmail: nextEmail } : {}),
        },
      },
    }));
  }, [googleStatus, updateAndPersistData]);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  // Debounced so rapid changes (reorder bursts, StrictMode double-invoke)
  // coalesce into one export. Always reads the latest state at fire time.
  const syncTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);
  const handleObsidianSynced = useCallback(() => {
    updateAndPersistData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        obsidian: prev.settings.obsidian
          ? { ...prev.settings.obsidian, lastSyncedAt: new Date().toISOString() }
          : prev.settings.obsidian,
      },
    }));
  }, [updateAndPersistData]);

  const syncToObsidianIfEnabled = useCallback(
    (_tasksToSync?: TaskItem[]) => {
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        const cfg = dataRef.current.settings.obsidian;
        if (!cfg?.enabled || !cfg.autoSync || !cfg.vaultPath) return;
        obsidianService
          .syncTasks(dataRef.current.tasks, dataRef.current.modes, cfg)
          .then((res) => {
            if (res.success) {
              updateAndPersistData((prev) => ({
                ...prev,
                settings: {
                  ...prev.settings,
                  obsidian: prev.settings.obsidian
                    ? { ...prev.settings.obsidian, lastSyncedAt: new Date().toISOString() }
                    : prev.settings.obsidian,
                },
              }));
            }
          })
          .catch((err) => {
            console.warn('Auto-sync to Obsidian notice:', err);
          });
      }, 900);
    },
    [updateAndPersistData]
  );

  // Two-way import: whenever a note under Control/Tasks changes on disk,
  // read everything back and reconcile. The file wins; the app never
  // re-exports here (the files are already the newer state).
  const handleObsidianTasksChanged = useCallback(async () => {
    const cfg = dataRef.current.settings.obsidian;
    if (!cfg?.enabled || !cfg.vaultPath) return;
    if (obsidianService.isSyncing()) return;
    try {
      const res = await obsidianService.readTasks(cfg);
      if (!res.success) return;
      const merged = mergeImportedTasks(
        dataRef.current.tasks,
        res.tasks,
        obsidianService.getLastExportedIds(),
        dataRef.current.modes
      );
      if (merged.changed) {
        updateAndPersistData((prev) => ({ ...prev, tasks: merged.tasks }));
        // Hand-made notes without an id get one written by a single export.
        if (merged.needsIdBackfill) syncToObsidianIfEnabled();
      }
    } catch (err) {
      console.warn('Obsidian tasks import failed:', err);
    }
  }, [updateAndPersistData, syncToObsidianIfEnabled]);

  useEffect(() => {
    if (!window.controlAPI?.onTasksFileChanged) return;
    return window.controlAPI.onTasksFileChanged(() => {
      void handleObsidianTasksChanged();
    });
  }, [handleObsidianTasksChanged]);

  // Reconcile once after boot so edits made while the app was closed land too.
  useEffect(() => {
    if (!isLoaded) return;
    void handleObsidianTasksChanged();
  }, [isLoaded, handleObsidianTasksChanged]);

  // Task Handlers
  const handleAddTask = (title: string, modeId?: string, cycles?: number, workMinutes?: number, breakMinutes?: number, destination?: TaskItem['googleTask']): TaskItem => {
    const googleTask = taskDestinationForList(googleStatus.tasks, destination);
    const newTask: TaskItem = {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      title: title.trim(),
      completed: false,
      order: dataRef.current.tasks.length,
      modeId: modeId,
      ...(googleTask ? { googleTask } : {}),
      ...(cycles !== undefined ? { cycles: clampCycles(cycles, 1) } : {}),
      ...(workMinutes !== undefined ? { workMinutes } : {}),
      ...(breakMinutes !== undefined ? { breakMinutes } : {}),
      createdAt: new Date().toISOString(),
    };
    updateAndPersistData((prev) => {
      const updatedTasks = [...prev.tasks, newTask];
      syncToObsidianIfEnabled(updatedTasks);
      return { ...prev, tasks: updatedTasks };
    });
    return newTask;
  };

  const handleAddQueueTask = useCallback((title: string): TaskItem => {
    const newTask: TaskItem = {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      title: title.trim(),
      completed: false,
      order: dataRef.current.tasks.length,
      modeId: activeSessionRef.current?.modeId,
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
      syncToObsidianIfEnabled(updatedTasks);
      return {
        ...prev,
        tasks: updatedTasks,
        activeSession: updatedActive,
      };
    });

    return newTask;
  }, [syncToObsidianIfEnabled, updateAndPersistData]);

  const handleAddExistingTaskToQueue = useCallback((taskId: string) => {
    updateAndPersistData((prev) => {
      const active = prev.activeSession || activeSessionRef.current;
      if (!active || active.taskIds.includes(taskId)) return prev;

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

  const handleUpdateTask = (task: TaskItem, expected: TaskItem): boolean => {
    if (dataRef.current.tasks.find(item => item.id === task.id) !== expected) {
      window.alert('This task changed. Review its current values before editing it again.');
      return false;
    }
    updateAndPersistData(prev => saveTaskWithPlannerLink(prev, task));
    syncToObsidianIfEnabled();
    return true;
  };

  const handleDeleteTask = (taskId: string) => {
    const task = dataRef.current.tasks.find(item => item.id === taskId);
    if (task?.spazioProjectId && !confirm(`Delete “${task.title}” from Control and its linked Spazio project?`)) return;
    if (!task) return;
    const current = dataRef.current;
    const next = deleteTasksFromData(current, item => item.id === taskId, { calendarAccountId: googleStatus.calendarAccountId });
    const linked = [];
    if (task.googleTask) linked.push('its Google Task');
    if (next.plans !== current.plans) linked.push('its Planner blocks and any older copies Control created in Google Calendar');
    if (linked.length && !confirm(`Delete “${task.title}” and ${linked.join(' and ')}?`)) return;
    updateAndPersistData(next);
    syncToObsidianIfEnabled();
  };

  const handleReorderTasks = (reordered: TaskItem[]) => {
    updateAndPersistData((prev) => {
      const remaining = new Map(prev.tasks.map(task => [task.id, task]));
      const tasks = reordered.flatMap(task => {
        const latest = remaining.get(task.id);
        remaining.delete(task.id);
        return latest ? [latest] : [];
      });
      tasks.push(...remaining.values());
      syncToObsidianIfEnabled(tasks);
      return { ...prev, tasks };
    });
  };

  const handleClearCompletedTasks = () => {
    const linkedCount = dataRef.current.tasks.filter(task => task.completed && task.spazioProjectId).length;
    if (linkedCount && !confirm(`Clear all completed tasks, including ${linkedCount} linked to Spazio?`)) return;
    const googleCount = dataRef.current.tasks.filter(task => task.completed && task.googleTask).length;
    if (googleCount && !confirm(`Clear all completed tasks, including ${googleCount} linked to Google Tasks?`)) return;
    updateAndPersistData((prev) => deleteTasksFromData(prev, task => task.completed, { keepPlannerBlocks: true }));
    syncToObsidianIfEnabled();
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
      spazio?: { validate: () => string | undefined; report: (error: string) => void };
      /** Auto-run/plan starts are pre-approved — skip the long-session confirm. */
      silent?: boolean;
      /** Planner block that launched this run; marked done when its cycle ends. */
      sourceBlock?: { id: string; date: string };
    }
  ): Promise<boolean> => {
    // Lock before the first await (admin auth, confirm, blocking). Without
    // this, double clicks spawn concurrent start flows and double prompts.
    if (activeSessionRef.current || startInFlightRef.current) return false;
    startInFlightRef.current = true;
    setIsStartingSession(true);

    try {
    const spazio = overrides?.spazio;
    const requestedTask = overrides?.taskTitle?.trim();
    const newTask = requestedTask ? {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      title: requestedTask,
      completed: false,
      order: dataRef.current.tasks.length,
      modeId: mode.id,
      createdAt: new Date().toISOString(),
    } satisfies TaskItem : null;
    const taskIds = newTask ? [newTask.id, ...selectedTaskIds] : selectedTaskIds;

    // Timing lives on the task being written. Legacy modes may still carry
    // durations from older stores, so they are read as a fallback.
    const firstTask = taskIds.length
      ? dataRef.current.tasks.find((t) => t.id === taskIds[0])
      : null;
    const workMins = resolveTaskWorkMinutes(firstTask, overrides?.workMins, mode.workDuration);
    const breakMins = resolveTaskBreakMinutes(firstTask, overrides?.breakMins, mode.breakDuration);
    const initialSecs = workMins * 60;
    // Cycles: explicit per-session override wins, then the strongest per-task
    // choice among the attached tasks, then the mode fallback (for tasks and
    // flows that predate per-task cycles). B-07: with no explicit override,
    // the queue is 1:1 — a longer task queue extends the run so no queued
    // task is silently ignored.
    let totalCycles = resolveSessionCycles({
      tasks: dataRef.current.tasks,
      taskIds,
      modeCycles: mode.cycles ?? DEFAULT_CYCLES,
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
    // S-03/S-08: unified long-session consent on ALL start paths (was only
    // one-click task starts). Uses long-break-aware wall time.
    const wallPreview = sessionWallMinutes(workMins, breakMins, totalCycles);
    if (!overrides?.silent && wallPreview > LONG_SESSION_CONFIRM_WALL_MINS) {
      const hours = Math.floor(wallPreview / 60);
      const mins = wallPreview % 60;
      const wallStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
      const titles = taskIds.map((id) => dataRef.current.tasks.find((t) => t.id === id)?.title).filter(Boolean).slice(0, 3).join(', ');
      if (!confirm(`Start ${totalCycles} block${totalCycles === 1 ? '' : 's'} in ${mode.name}?\n${workMins}m work / ${breakMins}m break · ~${wallStr} total${titles ? `\n${titles}` : ''}`)) {
        return false;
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
      blockingOverride: overrides?.blockingOverride,
      countTowardStats: mode.countTowardStats ?? true,
      allowBreakWebsites: mode.allowBreakWebsites !== false,
      startedAt: new Date().toISOString(),
      longBreakDurationMins: mode.longBreakDuration || 0,
      longBreakInterval: mode.longBreakInterval || 0,
      taskDwellSeconds: {},
      taskCycleOffsets,
      sourceBlockId: overrides?.sourceBlock?.id,
      sourceBlockDate: overrides?.sourceBlock?.date,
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
      return await rollbackSpazioStart(blocking.error || 'This mode did not activate blocking. Check its Shield settings in Control.');
    }
    if (blocking.error) {
      const coverage = blocking.enforced
        ? 'Only partial blocking is active.'
        : 'No blocking is active.';
      const continueWithoutFullShield = confirm(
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
        'Shield needs attention',
        `${blocking.error} ${coverage}`
      );
    }
    const startedSession = { ...newSessionState, phaseStartTime: Date.now() };
    if (spazio) {
      const error = await storage.afterPendingSaves(() => {
        const validation = spazio.validate();
        if (validation) return validation;
        return commitSpazioData({ activeSession: startedSession }) ? undefined : 'Control could not save the session.';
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
    setCompletedSessionSummary(null);
    setActiveTab('timer');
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
      const timeout = 'The request expired. Refresh before retrying.';
      if (expired()) return spazioFailure(timeout);
      const current = dataRef.current;
      if (request.action === 'list' || request.action === 'candidates') return spazioTaskList(current, request);

      if (request.action === 'open' || request.action === 'focus') {
        const task = request.taskId ? current.tasks.find(item =>
          item.id === request.taskId && item.spazioProjectId === request.projectId) : undefined;
        if (request.taskId && !task) return spazioFailure('This task is no longer linked to this project.');
        if (request.action === 'open' && task) {
          setPreferencesSection(null);
          setIsCommandPaletteOpen(false);
          setActiveTab('tasks');
          setTaskNavigation({ taskId: task.id });
          return spazioSuccess();
        }
        if (task && (task.completed || spazioRevision(task) !== request.revision)) {
          return spazioFailure('The task changed or is complete. Refresh before starting focus.');
        }
        if (activeSessionRef.current || startInFlightRef.current) return spazioFailure('A Control session is already active or starting.');
        const modeId = task?.modeId || request.modeId || current.settings.defaultModeId;
        const mode = current.modes.find(item => item.id === modeId);
        if (!mode) return spazioFailure('The configured Control mode no longer exists.');
        if (mode.blockingStrategy === 'none' ||
            (!mode.blocklist.length && !mode.blockedApps?.length && mode.appRestrictionMode !== 'allowlist')) {
          return spazioFailure('This mode has no blocking rules. Configure its Shield in Control.');
        }
        if (mode.blockingStrategy === 'selfcontrol' && mode.blocklist.length) {
          return spazioFailure('This mode uses irreversible SelfControl website blocking. Start it directly in Control.');
        }
        const validate = () => {
          if (expired()) return timeout;
          const latest = dataRef.current;
          if (latest.settings.blockingEnabled === false) return 'Enable blocking in Control before starting focus.';
          if (latest.modes.find(item => item.id === modeId) !== mode ||
              (task && !latest.tasks.includes(task))) return 'The task or mode changed while focus was starting.';
          if (activeSessionRef.current) return 'Another Control session is already active.';
          return undefined;
        };
        let error = 'Control did not start the focus session.';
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
        if (!commitSpazioData({ tasks })) return spazioFailure('Control could not save the task change.');
        syncToObsidianIfEnabled();
        return reply;
      });
    };
    const unsubscribe = api.onSpazioRequest(dispatch => {
      void handleRequest(dispatch)
        .catch(() => spazioFailure('Control could not complete the request.'))
        .then(reply => api.replyToSpazio(dispatch.id, reply))
        .catch(() => undefined);
    });
    void api.spazioReady().catch(() => undefined);
    return unsubscribe;
  }, [commitSpazioData, isLoaded, syncToObsidianIfEnabled]);

  // Purpose hands Control an exact Mode ID. No duration, blocklist, or mode
  // profile crosses the app boundary, so Modes stay the single source of truth.
  // control:// URLs may carry a mode *name* instead — resolve that too.
  const startPurposeSession = useCallback(async (request: PurposeSessionRequest) => {
    if (purposeRequestInFlightRef.current === request.id || activeSessionRef.current) return;

    const wanted = request.modeId.trim();
    const mode =
      data.modes.find((candidate) => candidate.id === wanted) ||
      data.modes.find((candidate) => candidate.name.toLowerCase() === wanted.toLowerCase());
    if (!mode) {
      await window.controlAPI?.acknowledgePurposeSessionRequest(request.id);
      window.controlAPI?.sendNotification(
        'Purpose could not start a session',
        'The selected Control Mode no longer exists.'
      );
      return;
    }

    purposeRequestInFlightRef.current = request.id;
    try {
      const started = await startSessionRef.current(mode, [], { taskTitle: request.purpose });
      if (started) {
        await window.controlAPI?.acknowledgePurposeSessionRequest(request.id);
      }
    } finally {
      purposeRequestInFlightRef.current = null;
    }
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
  const autoExecRef = useRef<{ blockId: string; date: string } | null>(null);
  const [autoExecFinishSignal, setAutoExecFinishSignal] = useState(0);
  const [autoExecFinishSessionId, setAutoExecFinishSessionId] = useState<string | null>(null);
  const autoExecEndWaiterRef = useRef<(() => void) | null>(null);
  // Outcome of the most recent session start's blocking attempt. Read by the
  // auto-execution start handler right after starting (starts are serialized
  // by the active-session guard, so this cannot race).
  const lastBlockingOutcome = useRef<{ enforced: boolean; error?: string } | null>(null);
  useEffect(() => {
    const api = window.controlAPI;
    if (!api?.onAutoExecStart || !api?.onAutoExecEnd) return;

    const stopStart = api.onAutoExecStart(async (req) => {
      try {
        const data = dataRef.current;
        const block = data.plans[req.date]?.blocks.find((b) => b.id === req.blockId);
        if (!block) return { success: true, started: false, reason: 'event-deleted' };
        if (block.status === 'completed') return { success: true, started: false, reason: 'event-completed' };
        if (blockKindOf(block) !== 'task') return { success: true, started: false, reason: 'not-a-session' };
        if (activeSessionRef.current) return { success: true, started: false, reason: 'session-active' };
        const mode = data.modes.find((m) => m.id === block.modeId);
        if (!mode) return { success: true, started: false, reason: 'mode-missing' };
        // Pre-approved by the schedule → silent start (no long-session prompt),
        // linked to the block's task so cycles credit it and "cycle x of z"
        // keeps counting across sittings. Blocking arms via the normal path.
        const started = await startSessionRef.current(mode, block.taskId ? [block.taskId] : [], {
          ...scheduleOverrides(block), silent: true,
        });
        if (!started) return { success: true, started: false, reason: 'session-active' };
        autoExecRef.current = { blockId: block.id, date: block.date };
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
        if (!active || active.sourceBlockId !== req.blockId || active.sourceBlockDate !== req.date) {
          // Session already ended, differs, or was never auto-started:
          // never touch another session's blockers.
          return { success: true, ended: false, reason: 'session-differs' };
        }
        // Mark the planner block completed through the normal save pipeline
        // (`status` is not a mirrored sync field — no spurious Google push).
        updateAndPersistData((prev) => {
          const plan = prev.plans[req.date];
          if (!plan) return prev;
          return {
            ...prev,
            plans: {
              ...prev.plans,
              [req.date]: {
                ...plan,
                blocks: plan.blocks.map((b) =>
                  b.id === req.blockId ? { ...b, status: 'completed' as const } : b
                ),
              },
            },
          };
        });
        autoExecRef.current = null;
        const finished = new Promise<void>((resolve) => { autoExecEndWaiterRef.current = resolve; });
        setAutoExecFinishSessionId(active.id);
        setAutoExecFinishSignal((n) => n + 1);
        await Promise.race([finished, new Promise<void>((_, reject) => setTimeout(() => reject(new Error('Scheduled session did not finish.')), 5000))]);
        return { success: true, ended: true };
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    return () => {
      stopStart();
      stopEnd();
    };
  }, [updateAndPersistData]);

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
      // End: the auto-started block reached its scheduled end.
      const active = activeSessionRef.current;
      const auto = active?.sourceBlockId && active.sourceBlockDate
        ? { blockId: active.sourceBlockId, date: active.sourceBlockDate }
        : autoExecRef.current;
      if (auto) {
        const occ = occs.find((o) => o.blockId === auto.blockId && o.date === auto.date);
        if (occ && now >= occ.endAtMs) {
          updateAndPersistData((prev) => {
            const plan = prev.plans[auto.date];
            if (!plan) return prev;
            return {
              ...prev,
              plans: {
                ...prev.plans,
                [auto.date]: {
                  ...plan,
                  blocks: plan.blocks.map((b) =>
                    b.id === auto.blockId ? { ...b, status: 'completed' as const } : b
                  ),
                },
              },
            };
          });
          autoExecRef.current = null;
          if (active) setAutoExecFinishSessionId(active.id);
          setAutoExecFinishSignal((n) => n + 1);
          return;
        }
      }
      if (activeSessionRef.current || autoExecRef.current) return;
      for (const occ of occs) {
        if (fallbackStartedRef.current.has(occ.key)) continue;
        if (!dueActions(occ, undefined, now).includes('start')) continue;
        fallbackStartedRef.current.add(occ.key);
        const block = data.plans?.[occ.date]?.blocks.find((b) => b.id === occ.blockId);
        if (!block || block.status === 'completed' || blockKindOf(block) !== 'task') continue;
        const mode = data.modes.find((m) => m.id === block.modeId);
        if (!mode) continue;
        const started = await startSessionRef.current(mode, block.taskId ? [block.taskId] : [], {
          ...scheduleOverrides(block), silent: true,
        });
        if (started) autoExecRef.current = { blockId: block.id, date: block.date };
        break; // one start per tick, same as the main-process policy
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 30 * 1000);
    return () => window.clearInterval(id);
  }, [updateAndPersistData]);

  // Update live active session state
  const handleUpdateSessionState = useCallback((updated: ActiveSessionState) => {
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
      let tasks = prev.tasks;
      if (taskId) {
        tasks = tasks.map((t) => {
          if (t.id !== taskId) return t;
          const total = typeof t.cycles === 'number' && Number.isFinite(t.cycles) ? t.cycles : 0;
          const done = (t.cyclesCompleted || 0) + 1;
          return { ...t, cyclesCompleted: total > 0 ? Math.min(total, done) : done };
        });
      }
      if (coversWholeBlock && active?.sourceBlockId && active.sourceBlockDate) {
        const plan = prev.plans[active.sourceBlockDate];
        if (plan) {
          return {
            ...prev,
            tasks,
            plans: {
              ...prev.plans,
              [active.sourceBlockDate]: {
                ...plan,
                blocks: plan.blocks.map((b) =>
                  b.id === active.sourceBlockId ? { ...b, status: 'completed' as const } : b
                ),
              },
            },
          };
        }
      }
      return { ...prev, tasks };
    });
  }, [updateAndPersistData]);

  // Finish session normally
  const handleFinishSession = useCallback((sessionSummary: ControlSession) => {
    const dwell = activeSessionRef.current?.taskDwellSeconds;
    updateAndPersistData((prev) => ({
      ...prev,
      sessions: [sessionSummary, ...prev.sessions],
      tasks: sessionSummary.countTowardStats
        ? allocateSessionMinutes(sessionSummary, prev.tasks, dwell)
        : prev.tasks,
      activeSession: null,
    }));
    setActiveSession(null);
    activeSessionRef.current = null;
    autoExecEndWaiterRef.current?.();
    autoExecEndWaiterRef.current = null;
    setCompletedSessionSummary(sessionSummary);
  }, [updateAndPersistData]);

  // Cancel session — B-05: never silently drop real work. Sessions with
  // ≥60s of accumulated control are recorded as cancelled so History/Stats
  // agree with the timer; shorter ones are discarded as noise.
  const handleCancelSession = useCallback(() => {
    // Clearing activeSession drives the single declarative stop path.
    const active = activeSessionRef.current;
    setActiveSession(null);
    activeSessionRef.current = null;
    updateAndPersistData((prev) => {
      if (!active) return { ...prev, activeSession: null };
      const accSecs = (active.accumulatedWorkSeconds || 0);
      if (accSecs >= 60) {
        const actualMins = Math.max(1, Math.round(accSecs / 60));
        const cancelled: ControlSession = {
          id: active.id,
          modeId: active.modeId,
          modeName: active.modeName,
          modeIcon: active.modeIcon,
          isChillMode: !!active.isChillMode,
          startTime: active.startedAt,
          endTime: new Date().toISOString(),
          plannedWorkMinutes: active.totalCycles * active.workDurationMins,
          actualWorkMinutes: actualMins,
          plannedCycles: active.totalCycles,
          completedCycles: active.completedCyclesCount || 0,
          status: 'cancelled',
          countTowardStats: active.countTowardStats,
          tasksTotal: active.taskIds.length,
          tasksCompleted: (active.completedTaskIds || []).length,
          // B-19: carry attached task ids for minute attribution.
          taskIds: [...active.taskIds],
          finishedEarly: (active.completedCyclesCount || 0) < active.totalCycles,
          skippedPhases: (active as unknown as { skippedPhases?: number }).skippedPhases || 0,
        };
        return { ...prev, activeSession: null, sessions: [...prev.sessions, cancelled] };
      }
      // S-17: explain the discard instead of silent loss.
      window.controlAPI?.sendNotification?.('Session discarded', 'Under 60 seconds — nothing was saved.');
      return { ...prev, activeSession: null };
    });
    setCompletedSessionSummary(null);
    setActiveTab('tasks');
  }, [updateAndPersistData]);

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
    updateAndPersistData((prev) => ({ ...prev, modes: updatedModes }));
    refreshActiveModeRestrictions(updatedModes);
  };

  const handleSaveDefaultMode = (mode: StudyMode) => {
    const currentModes = dataRef.current.modes;
    const modes = currentModes.some((item) => item.id === mode.id)
      ? currentModes.map((item) => item.id === mode.id ? { ...mode, folderId: item.folderId } : item)
      : [...currentModes, mode];
    updateAndPersistData((prev) => ({
      ...prev,
      modes,
      settings: { ...prev.settings, defaultModeId: mode.id },
    }));
    refreshActiveModeRestrictions(modes);
  };

  const handleSaveModeFolders = (modeFolders: ModeFolder[]) => {
    updateAndPersistData((prev) => ({ ...prev, modeFolders }));
  };

  const handleSaveModesAndFolders = (updatedModes: StudyMode[], modeFolders: ModeFolder[]) => {
    updateAndPersistData((prev) => ({ ...prev, modes: updatedModes, modeFolders }));
    refreshActiveModeRestrictions(updatedModes);
  };

  const handleSaveNotes = (notes: Note[]) => {
    updateAndPersistData((prev) => ({ ...prev, notes }));
  };

  const handleSaveNoteFolders = (noteFolders: NoteFolder[]) => {
    updateAndPersistData((prev) => ({ ...prev, noteFolders }));
  };

  const handleSaveNotesAndFolders = (notes: Note[], noteFolders: NoteFolder[]) => {
    updateAndPersistData((prev) => ({ ...prev, notes, noteFolders }));
  };

  const handleSavePlan = (date: string, plan: DayPlan, options?: PlannerSaveOptions) => {
    // Mirror planner blocks to tasks so events appear in the Tasks view.
    // Functional update: rapid successive saves (drag + modal + template)
    // must never operate on a stale task list and duplicate mirrors.
    updateAndPersistData((prev) => {
      const nextBlocks = plan.blocks || [];
      const nextById = new Map(nextBlocks.map((b) => [b.id, b]));
      const cleanOf = (s: string) => stripDateSuffix(s || '').trim().toLowerCase();

      // The first placed block supplies a native task's scheduled date and
      // local time. Moving that same block updates the schedule; other cycles
      // can be planned independently.
      const previousBlocks = new Map((prev.plans[date]?.blocks ?? []).map(block => [block.id, block]));
      const movedFrom = options?.movedFrom;
      const sourcePlan = movedFrom && prev.plans[movedFrom.date];
      const sourceBlock = sourcePlan && sourcePlan.blocks.find(block => block.id === movedFrom.blockId);
      if (sourceBlock) previousBlocks.set(sourceBlock.id, sourceBlock);
      const firstLinkedBlocks = new Map<string, ScheduleBlock>();
      for (const block of nextBlocks) {
        if (!block.taskId || !blockMirrorsTask(block) || previousBlocks.has(block.id)) continue;
        const first = firstLinkedBlocks.get(block.taskId);
        if (!first || block.startTime < first.startTime) firstLinkedBlocks.set(block.taskId, block);
      }
      let tasks = prev.tasks.map(task => {
        const moved = task.scheduledDate ? nextBlocks.find(block => {
          if (block.taskId !== task.id || !blockMirrorsTask(block)) return false;
          const previousBlock = previousBlocks.get(block.id);
          return previousBlock != null && previousBlock.date === task.scheduledDate &&
            (previousBlock.allDay ? undefined : previousBlock.startTime) === task.scheduledTime &&
            (previousBlock.date !== block.date ||
              (block.allDay ? undefined : block.startTime) !== task.scheduledTime);
        }) : undefined;
        const first = !task.scheduledTime ? firstLinkedBlocks.get(task.id) : undefined;
        const scheduled = moved || first;
        const linkedEdit = task.googleTask ? nextBlocks.find(block => {
          const previous = previousBlocks.get(block.id);
          return block.taskId === task.id && block.cycleIndex == null && blockMirrorsTask(block) && previous &&
            (previous.modeName !== block.modeName || previous.description !== block.description);
        }) : undefined;
        if (!scheduled && !linkedEdit) return task;
        const previous = linkedEdit ? previousBlocks.get(linkedEdit.id) : undefined;
        return {
          ...task,
          ...(scheduled ? { scheduledDate: date, scheduledTime: scheduled.allDay ? undefined : scheduled.startTime } : {}),
          ...(linkedEdit && previous?.modeName !== linkedEdit.modeName ? { title: linkedEdit.modeName } : {}),
          ...(linkedEdit && previous?.description !== linkedEdit.description ? { description: linkedEdit.description } : {}),
        };
      });

      // Remove mirrored tasks for blocks that no longer exist on THIS date,
      // or that were changed into a calendar-only kind (event/reminder).
      // A calendar task is only considered removed from the calendar if it belonged
      // to this date originally and is not in nextById.
      // S-13: completed mirrors and adopted manual tasks (!t.id.startsWith('task-cal-'))
      // are kept as manual tasks (user tasks and completion must not vanish).
      const prevDateBlockIds = new Set(previousBlocks.keys());
      tasks = tasks.flatMap((t) => {
        if (t.source === 'calendar' && t.sourceId && prevDateBlockIds.has(t.sourceId)) {
          const nextBlock = nextById.get(t.sourceId);
          if (nextBlock && blockMirrorsTask(nextBlock)) return [t];
          if (t.completed || !t.id.startsWith('task-cal-')) {
            return [{ ...t, source: 'manual' as const, sourceId: undefined }];
          }
          return [];
        }
        return [t];
      });

      // Upsert mirrored tasks for blocks that exist.
      // Cycle blocks (`b.taskId` set) are already one cycle of an EXISTING
      // task — mirroring them would spawn one dummy task per cycle. Events and
      // reminders are calendar-only and never enter the task queue.
      for (const b of nextBlocks) {
        if (b.taskId || !blockMirrorsTask(b)) continue;
        const existingTask = tasks.find((t) => t.source === 'calendar' && t.sourceId === b.id);
        const wasAllDay = previousBlocks.get(b.id)?.allDay;
        const schedule = b.allDay || wasAllDay
          ? { scheduledDate: date, scheduledTime: b.allDay ? undefined : b.startTime }
          : {};
        if (existingTask) {
          const mode = prev.modes.find((m) => m.id === b.modeId);
          const display = (b.modeName || mode?.name || 'Planned block').trim();
          if (
            existingTask.title !== display ||
            (existingTask.modeId || undefined) !== (b.modeId || undefined) ||
            ((b.allDay || wasAllDay) &&
              (existingTask.scheduledDate !== date || existingTask.scheduledTime !== schedule.scheduledTime))
          ) {
            tasks = tasks.map((t) =>
              t.id === existingTask.id
                ? { ...t, ...schedule, title: display, modeId: b.modeId || undefined }
                : t
            );
          }
        } else {
          const mode = prev.modes.find((m) => m.id === b.modeId);
          const display = (b.modeName || mode?.name || 'Planned block').trim();
          // Adopt: the block was scheduled from an existing manual task with
          // the same (display) title — link that task instead of adding a
          // second task-cal-* copy that looks like a duplicate.
          const manualMatch = tasks.find(
            (t) =>
              t.source !== 'calendar' &&
              !t.googleTask &&
              !t.completed &&
              cleanOf(t.title) === cleanOf(display) &&
              cleanOf(display).length > 0
          );
          if (manualMatch) {
            tasks = tasks.map((t) =>
              t.id === manualMatch.id
                ? { ...t, ...schedule, source: 'calendar' as const, sourceId: b.id, modeId: t.modeId || b.modeId || undefined }
                : t
            );
          } else {
            const newTask: TaskItem = {
              ...schedule,
              id: `task-cal-${b.id}`,
              title: display,
              completed: b.status === 'completed',
              description: b.description,
              order: tasks.length,
              // A block planned without a mode becomes a task with no mode.
              modeId: b.modeId || undefined,
              createdAt: b.createdAt || new Date().toISOString(),
              source: 'calendar',
              sourceId: b.id,
            };
            // Guard against a stale double-save inserting the same id twice.
            if (!tasks.some((t) => t.id === newTask.id)) {
              tasks = [...tasks, newTask];
            }
          }
        }
      }

      // Heal leftovers from the old double-create bug: an uncompleted manual
      // task with the same display title as a calendar mirror, holding no
      // recorded progress, is the orphaned extra copy — drop it.
      const mirrorTitles = new Set(
        tasks
          .filter((t) => t.source === 'calendar' && t.sourceId)
          .map((t) => cleanOf(t.title))
      );
      tasks = tasks.filter((t) => {
        if (t.source === 'calendar' || t.googleTask || t.completed || !mirrorTitles.has(cleanOf(t.title))) return true;
        const hasProgress =
          (t.controlMinutes || 0) > 0 || t.review != null || t.targetCount != null || t.estimateMinutes != null;
        return hasProgress;
      });

      // Preserve completed state for existing mirrored tasks based on block status
      tasks = tasks.map((t) => {
        if (t.source === 'calendar' && t.sourceId && nextById.has(t.sourceId)) {
          const b = nextById.get(t.sourceId)!;
          if (t.completed !== (b.status === 'completed')) {
            return {
              ...t,
              completed: b.status === 'completed',
              completedAt: b.status === 'completed' ? t.completedAt || new Date().toISOString() : undefined,
            };
          }
        }
        return t;
      });

      const updated = {
        ...prev,
        plans: {
          ...prev.plans,
          ...(sourcePlan && sourceBlock ? {
            [sourcePlan.date]: {
              ...sourcePlan,
              blocks: sourcePlan.blocks.filter(block => block.id !== sourceBlock.id),
              updatedAt: plan.updatedAt,
            },
          } : {}),
          [date]: plan,
        },
        tasks,
      };
      const destination = taskDestinationForList(googleStatus.tasks, options?.googleTask?.destination);
      const plannerTask = destination && tasks.find(task => task.source === 'calendar' && task.sourceId === options?.googleTask?.blockId);
      const linked = destination && plannerTask && !plannerTask.spazioProjectId
        ? saveTaskWithPlannerLink(updated, { ...plannerTask, googleTask: destination })
        : updated;
      syncToObsidianIfEnabled(linked.tasks);
      return options?.deletedTaskBlock
        ? queueTaskCalendarDeletions(linked, [options.deletedTaskBlock], googleStatus.calendarAccountId)
        : linked;
    });
  };

  const handleSaveSettings = (settings: UserSettings) => {
    updateAndPersistData((prev) => ({ ...prev, settings }));
    plannerMd.setVaultPath(settings.obsidian?.vaultPath || '');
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
    updateAndPersistData((prev) => ({
      ...prev,
      sessions: prev.sessions.filter((s) => s.id !== sessionId),
    }));
  };

  const handleClearAllSessions = () => {
    updateAndPersistData((prev) => ({ ...prev, sessions: [] }));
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

  const handleImportBackup = (imported: ControlAppData) => {
    const theme = normalizeThemeId(imported.settings.theme);
    persistData({ ...imported, settings: { ...imported.settings, theme } });
  };

  // Global Keyboard Shortcuts (Cmd+K for Command Palette & Cmd+1-7 for Tabs)
  useEffect(() => {
    if (showOnboarding) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Toggle Command Palette with Cmd+K / Ctrl+K
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }

      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
        const num = parseInt(e.key, 10);
        const tabMap: Record<number, NavTab> = {
          1: 'tasks',
          2: 'timer',
          3: 'planner',
          4: 'modes',
          5: 'history',
          6: 'notes',
          7: 'settings',
        };
        if (tabMap[num]) {
          e.preventDefault();
          setActiveTab(tabMap[num]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showOnboarding]);

  const handleSectionSwipe = useSectionSwipe(activeTab, setActiveTab,
    !showOnboarding && !preferencesSection && !isCommandPaletteOpen && !feedbackOpen && !isLeaveModalOpen);

  if (!isLoaded) return <WorkspaceLoading />;

  const focusMode = resolveMode(data);
  const focusMinutes = resolveTaskWorkMinutes(null, data.settings.quickFocusMinutes, focusMode.workDuration);
  const focusBlocking = data.settings.quickFocusBlocking ?? data.settings.blockingEnabled;

  const startTask = (task: TaskItem, presetOverride?: StudyMode) => {
    const preset = presetOverride ?? data.modes.find((mode) => mode.id === task.modeId);
    void handleStartSession(preset ?? focusMode, [task.id], preset ? undefined : {
      workMins: task.workMinutes ?? focusMinutes,
      blockingOverride: focusBlocking,
    });
  };

  const notesViewProps = {
    notes: data.notes || [],
    noteFolders: data.noteFolders || [],
    modes: data.modes,
    obsidianConfig: data.settings.obsidian,
    onSaveNotes: handleSaveNotes,
    onSaveFolders: handleSaveNoteFolders,
    onSaveNotesAndFolders: handleSaveNotesAndFolders,
    onBackToTasks: () => setActiveTab('tasks'),
    theme,
  };

  return (
    <div
      data-theme-mode={currentTheme.isDark ? 'dark' : 'light'}
      className="control-shell flex flex-col h-screen overflow-hidden transition-colors duration-300 relative"
      style={{
        backgroundColor: currentTheme.bgPrimary,
        color: currentTheme.textPrimary,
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
        onSelectTab={setActiveTab}
        activeSession={activeSession}
        reducedMotion={data.settings.reducedMotion}
        onOpenPreferences={setPreferencesSection}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
      />

      {/* Main Content Workspace */}
      <main onWheel={handleSectionSwipe} data-section={activeTab === 'launcher' ? 'tasks' : activeTab} className="control-workspace flex-1 flex flex-col overflow-hidden relative z-10 min-w-0 min-h-0">
        <Suspense fallback={<WorkspaceLoading />}>
        {/* Tab 1: Tasks & Control Studio (The Main View!) */}
        {(activeTab === 'tasks' || activeTab === 'launcher') && (
          <TasksView
            tasks={data.tasks}
            taskNavigation={taskNavigation}
            modes={data.modes}
            modeFolders={data.modeFolders}
            sessions={data.sessions}
            dailyGoalMinutes={data.settings.dailyGoalMinutes}
            googleTasks={googleStatus.tasks}
            onAddTask={handleAddTask}
            onUpdateTask={handleUpdateTask}
            onDeleteTask={handleDeleteTask}
            onReorderTasks={handleReorderTasks}
            onClearCompletedTasks={handleClearCompletedTasks}
            onStartControlWithTask={startTask}
            isStartingSession={isStartingSession}
            onOpenPlanner={(taskId) => { setPlannerTaskId(taskId || null); setActiveTab('planner'); }}
            theme={theme}
            obsidianConfig={data.settings.obsidian}
            onObsidianSynced={handleObsidianSynced}
          />
        )}

        {/* Tab 2: Control Timer (Active Session View / Session Completion Summary) */}
        {/* The timer stays mounted while other tabs are visible. A hidden
            unmount used to stop the blocker and freeze phase transitions. */}
        {activeSession && (
          <div
            className={
              activeTab === 'timer'
                ? 'control-scroll-under-toolbar flex-1 flex flex-col overflow-hidden min-h-0'
                : 'hidden'
            }
          >
            <ActiveSessionView
              sessionState={activeSession}
              allTasks={data.tasks}
              modes={data.modes}
              blockingActive={sessionBlockingActive}
              blockingError={sessionBlockingError}
              isVisible={activeTab === 'timer'}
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
              onCancelSession={handleCancelSession}
              onRequestLeave={() => setIsLeaveModalOpen(true)}
              theme={theme}
              settings={data.settings}
              externalFinishSignal={autoExecFinishSignal}
              externalFinishSessionId={autoExecFinishSessionId}
              scheduledEndAt={(() => {
                if (!activeSession.sourceBlockId || !activeSession.sourceBlockDate) return undefined;
                const block = data.plans[activeSession.sourceBlockDate]?.blocks.find((b) => b.id === activeSession.sourceBlockId);
                if (!block) return undefined;
                const auto = autoExecRef.current;
                if (auto?.blockId !== block.id || auto.date !== block.date) return undefined;
                const end = new Date(`${block.date}T${block.endTime}:00`).getTime();
                return Number.isFinite(end) ? end : undefined;
              })()}
            />
          </div>
        )}

        {activeTab === 'timer' &&
          !activeSession &&
          (completedSessionSummary ? (
            <SessionCompletionView
              session={completedSessionSummary}
              onReturnToLauncher={() => {
                setCompletedSessionSummary(null);
                setActiveTab('timer');
              }}
              onViewHistory={() => {
                setCompletedSessionSummary(null);
                setActiveTab('history');
              }}
              onViewTasks={() => {
                setCompletedSessionSummary(null);
                setActiveTab('tasks');
              }}
              theme={theme}
            />
          ) : (
            <FocusLauncher
              minutes={focusMinutes}
              blocking={focusBlocking}
              blockingAvailable={data.settings.blockingEnabled && focusMode.blockingStrategy !== 'none'}
              mode={focusMode}
              tasks={data.tasks}
              theme={theme}
              onSaveMode={handleSaveDefaultMode}
              starting={isStartingSession}
              onMinutes={(minutes) => handleSaveSettings({ ...dataRef.current.settings, quickFocusMinutes: minutes })}
              onBlocking={(blocking) => handleSaveSettings({ ...dataRef.current.settings, quickFocusBlocking: blocking })}
              onStart={(minutes, taskId) => void handleStartSession(focusMode, taskId ? [taskId] : [], {
                workMins: minutes, cycles: 1, blockingOverride: focusBlocking, silent: true,
              })}
              onOpenModes={() => setActiveTab('modes')}
            />
          ))}

        {/* Tab 4: Day Planner & Smart Calendar */}
        {activeTab === 'planner' && (
          <PlannerView
            reducedMotion={data.settings.reducedMotion}
            autoStartEnabled={data.settings.autoExecute?.enabled ?? true}
            initialTaskId={plannerTaskId}
            onInitialTaskHandled={() => setPlannerTaskId(null)}
            modes={data.modes}
            modeFolders={data.modeFolders}
            sessions={data.sessions}
            plans={data.plans}
            tasks={data.tasks}
            onOpenTask={(task) => { setTaskNavigation({ taskId: task.id }); setActiveTab('tasks'); }}
            onStartTask={startTask}
            onSavePlan={handleSavePlan}
            onOpenCalendarSettings={() => setPreferencesSection('calendar')}
            onStartBlockInTimer={(block) => {
              const task = data.tasks.find((item) => item.id === block.taskId);
              const preset = data.modes.find((mode) => mode.id === block.modeId) ??
                data.modes.find((mode) => mode.id === task?.modeId);
              void handleStartSession(preset ?? focusMode, task ? [task.id] : [], {
                ...scheduleOverrides(block),
                blockingOverride: block.controlMode ?? (preset ? undefined : focusBlocking),
              });
            }}
            theme={theme}
          />
        )}

        {/* Tab 5: Custom Study Modes Manager */}
        {activeTab === 'modes' && (
          <ModesManager
            modes={data.modes}
            modeFolders={data.modeFolders || []}
            onSaveModes={handleSaveModes}
            onSaveFolders={handleSaveModeFolders}
            onSaveModesAndFolders={handleSaveModesAndFolders}
            onSelectMode={(id) => {
              handleSaveSettings({ ...dataRef.current.settings, defaultModeId: id });
              setActiveTab('timer');
            }}
            onBackToLauncher={() => setActiveTab('timer')}
            theme={theme}
          />
        )}

        {/* Tab 6: Control History & Analytics */}
        {activeTab === 'history' && (
          <HistoryView
            sessions={data.sessions}
            modes={data.modes}
            dailyGoalMinutes={data.settings.dailyGoalMinutes}
            activitySamples={data.activitySamples}
            onChangeDailyGoal={(minutes) => handleSaveSettings({ ...data.settings, dailyGoalMinutes: minutes })}
            distractions={data.distractions}
            onSaveModes={handleSaveModes}
            onDeleteSession={handleDeleteSession}
            onClearAllSessions={handleClearAllSessions}
            onBackToTasks={() => setActiveTab('tasks')}
            theme={theme}
          />
        )}

        {/* Tab 7: Settings & Appearance */}
        {activeTab === 'settings' && (
          <SettingsView
            settings={data.settings}
            modes={data.modes}
            tasks={data.tasks}
            onSaveSettings={handleSaveSettings}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onBackToTasks={() => setActiveTab('tasks')}
            onOpenFeedback={() => setFeedbackOpen(true)}
            onEnableTelemetry={handleEnableTelemetry}
            theme={theme}
          />
        )}

        {/* Notes */}
        {activeTab === 'notes' && <NotesView {...notesViewProps} />}
        </Suspense>
      </main>

      {preferencesSection && (
        <div className="control-preferences-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreferencesSection(null); }}>
          <div ref={preferencesRef} tabIndex={-1} className="control-preferences-dialog" role="dialog" aria-modal="true" aria-label="Settings">
            <Suspense fallback={<WorkspaceLoading />}>
              <SettingsView settings={data.settings} modes={data.modes} tasks={data.tasks}
                onSaveSettings={handleSaveSettings} onExportBackup={handleExportBackup} onImportBackup={handleImportBackup}
                onBackToTasks={() => setPreferencesSection(null)}
                onOpenFeedback={() => setFeedbackOpen(true)} onEnableTelemetry={handleEnableTelemetry}
                theme={theme} section={preferencesSection} />
            </Suspense>
          </div>
        </div>
      )}

      {showOnboarding && (
        <Onboarding
          theme={theme}
          reducedMotion={!!data.settings.reducedMotion}
          onDismiss={needsOnboarding ? undefined : () => setIsIntroductionOpen(false)}
          onComplete={(blockingSelected) => {
            updateAndPersistData((current) => {
              const settings = completeOnboardingSettings(current.settings, blockingSelected);
              return settings === current.settings ? current : { ...current, settings };
            });
            setIsIntroductionOpen(false);
            setPreferencesSection(null);
            setIsCommandPaletteOpen(false);
            setActiveTab('timer');
          }}
        />
      )}

      {/* Omni Spotlight Command Palette (Cmd+K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onSelectTab={setActiveTab}
        modes={data.modes}
        tasks={data.tasks}
        theme={theme}
        onChangeTheme={(theme) => handleSaveSettings({ ...data.settings, theme })}
        onStartSession={handleStartSession}
        onStartTask={startTask}
        onAddTask={handleAddTask}
      />

      {/* Instant Control Exit / Reflection Modal */}
      <LeaveLockModal
        isOpen={isLeaveModalOpen}
        onClose={() => setIsLeaveModalOpen(false)}
        onConfirmLeave={handleConfirmLeave}
        onMinimizeToTray={handleMinimizeToTray}
        theme={theme}
        activeSessionName={activeSession?.modeName}
      />

      {/* Feedback composer (menu bar Help → Send Feedback, or Settings) */}
      <FeedbackComposer
        isOpen={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        theme={theme}
        installationId={data.settings.installationId}
      />
    </div>
  );
};

export default App;
