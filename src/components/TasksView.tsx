import React, { useState, useEffect, useCallback } from 'react';
import confetti from 'canvas-confetti';
import {
  Plus, Check, Trash2, GripVertical, Play, CheckCircle2, Circle,
  Shield, X, Sparkles, Layers, Calendar,
  FolderSync, Flame, Target, RotateCcw
} from 'lucide-react';
import { TaskItem, StudyMode, ModeFolder, ThemeId, ObsidianConfig, ControlSession } from '../types';
import { THEMES } from '../styles/themes';
import { DEFAULT_BLOCKLIST } from '../services/defaultData';
import { DynamicIcon } from './DynamicIcon';
import { obsidianService } from '../services/obsidian';
import { stripDateSuffix, preserveDateSuffix } from '../services/taskTitles';
import { groupModesByFolder } from '../services/modeFolders';
import { localDayKey, minutesOnDay } from '../services/progress';
import { clampCycles, DEFAULT_WORK_MINUTES, DEFAULT_BREAK_MINUTES, DEFAULT_CYCLES, checkQuestionDensity } from '../services/sessionFlow';
import { dueReviews, gradeReview, startReviewing } from '../services/reviews';
import { ModeViewToggle } from './ModeViewToggle';
import { useModeViewPref } from './useModeViewPref';

interface TasksViewProps {
  tasks: TaskItem[];
  taskNavigation?: { taskId: string } | null;
  notesPanel: React.ReactNode;
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  sessions?: ControlSession[];
  dailyGoalMinutes?: number;
  obsidianConfig?: ObsidianConfig;
  onAddTask: (title: string, modeId?: string, cycles?: number, workMinutes?: number, breakMinutes?: number) => TaskItem;
  onUpdateTask: (task: TaskItem, expected: TaskItem) => boolean;
  onDeleteTask: (taskId: string) => void;
  onReorderTasks: (reordered: TaskItem[]) => void;
  onClearCompletedTasks: () => void;
  onStartControlWithTask: (task: TaskItem, modeOverride?: StudyMode) => void;
  onStartStandaloneSession: (mode: StudyMode, selectedTaskIds: string[], cycles?: number) => void;
  /** True while auth/blocking is starting; prevents duplicate start flows. */
  isStartingSession?: boolean;
  onOpenPlanner?: (taskId?: string) => void;
  preferredModeId?: string;
  userName?: string;
  theme: ThemeId;
  onObsidianSynced?: (at: string) => void;
}

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  taskNavigation,
  notesPanel,
  modes,
  modeFolders,
  sessions,
  dailyGoalMinutes,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onReorderTasks,
  onClearCompletedTasks,
  onStartControlWithTask,
  onStartStandaloneSession,
  isStartingSession = false,
  onOpenPlanner,
  preferredModeId,
  userName,
  theme,
  obsidianConfig,
  onObsidianSynced,
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

  const [isSyncingObsidian, setIsSyncingObsidian] = useState(false);
  const [obsidianFeedback, setObsidianFeedback] = useState<string | null>(null);

  const handleManualSyncObsidian = async () => {
    if (!obsidianConfig || !obsidianConfig.vaultPath) return;
    setIsSyncingObsidian(true);
    setObsidianFeedback(null);
    try {
      const res = await obsidianService.syncTasks(tasks, modes, obsidianConfig);
      if (res.success) {
        onObsidianSynced?.(new Date().toISOString());
        setObsidianFeedback(`Synced ${res.syncedCount} tasks`);
        setTimeout(() => setObsidianFeedback(null), 3000);
      } else {
        setObsidianFeedback('Sync failed');
        setTimeout(() => setObsidianFeedback(null), 3000);
      }
    } catch {
      setObsidianFeedback('Sync failed');
      setTimeout(() => setObsidianFeedback(null), 3000);
    } finally {
      setIsSyncingObsidian(false);
    }
  };

  const [newTitle, setNewTitle] = useState('');
  const [selectedModeId, setSelectedModeId] = useState<string>(modes[0]?.id || 'mode-deep-work');
  useEffect(() => {
    if (preferredModeId && modes.some((mode) => mode.id === preferredModeId)) {
      setSelectedModeId(preferredModeId);
      setModalSelectedModeId(preferredModeId);
    }
  }, [preferredModeId, modes]);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const editingTaskId = editingTask?.id;
  useEffect(() => {
    if (!taskNavigation) return;
    const row = document.getElementById(`control-task-${taskNavigation.taskId}`);
    if (!row) return;
    const section = row.closest('details');
    if (section) section.open = true;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center' });
  }, [taskNavigation]);
  const [editTitle, setEditTitle] = useState('');
  const [editEstimate, setEditEstimate] = useState('');
  const [editTargetCount, setEditTargetCount] = useState('');
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const [modePickerView, setModePickerView] = useModeViewPref();

  // Mode Selection Modal state for adding task
  const [isModeModalOpen, setIsModeModalOpen] = useState(false);
  const [pendingTaskTitle, setPendingTaskTitle] = useState('');
  const [modalSelectedModeId, setModalSelectedModeId] = useState<string>(modes[0]?.id || 'mode-deep-work');
  // Time and cycles chosen for the task being written (per-task, not per-mode).
  const [pendingTaskCycles, setPendingTaskCycles] = useState<number>(DEFAULT_CYCLES);
  const [pendingTaskWorkMinutes, setPendingTaskWorkMinutes] = useState<number>(DEFAULT_WORK_MINUTES);
  const [pendingTaskBreakMinutes, setPendingTaskBreakMinutes] = useState<number>(DEFAULT_BREAK_MINUTES);

  // Mode change modal for existing task
  const [taskForModeChange, setTaskForModeChange] = useState<TaskItem | null>(null);

  const selectedMode = modes.find((m) => m.id === selectedModeId) || modes[0];

  // Folder-grouped mode ordering for the pickers (flat key order untouched).
  const folderNameById = new Map((modeFolders || []).map((f) => [f.id, f.name]));
  const showFolderLabels = (modeFolders?.length || 0) > 0;
  const orderedModes = groupModesByFolder(modes, modeFolders || []).flatMap((g) => g.modes);
  const modeGroupLabel = (folderId?: string) =>
    showFolderLabels ? (folderId ? folderNameById.get(folderId) || 'Ungrouped' : 'Ungrouped') : '';
  const modePickerEntries: Array<{ label: string | null; m: StudyMode; idx: number }> = (() => {
    const entries: Array<{ label: string | null; m: StudyMode; idx: number }> = [];
    let prev: string | null = null;
    for (const m of orderedModes) {
      const label = modeGroupLabel(m.folderId);
      const show = showFolderLabels && label !== prev;
      prev = label;
      entries.push({ label: show ? label : null, m, idx: modes.indexOf(m) });
    }
    return entries;
  })();

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setPendingTaskTitle(newTitle.trim());
    setModalSelectedModeId(selectedModeId);
    setPendingTaskCycles(DEFAULT_CYCLES);
    setPendingTaskWorkMinutes(DEFAULT_WORK_MINUTES);
    setPendingTaskBreakMinutes(DEFAULT_BREAK_MINUTES);
    setIsModeModalOpen(true);
  };

  const handleConfirmAdd = useCallback((action: 'start' | 'queue') => {
    if (!pendingTaskTitle.trim()) return;
    const chosenMode = modes.find((m) => m.id === modalSelectedModeId) || selectedMode;
    const newTask = onAddTask(
      pendingTaskTitle.trim(),
      modalSelectedModeId,
      pendingTaskCycles,
      pendingTaskWorkMinutes,
      pendingTaskBreakMinutes
    );
    setNewTitle('');
    setPendingTaskTitle('');
    setIsModeModalOpen(false);

    if (action === 'start') {
      onStartControlWithTask(newTask, chosenMode);
    }
  }, [modalSelectedModeId, modes, onAddTask, onStartControlWithTask, pendingTaskBreakMinutes, pendingTaskCycles, pendingTaskTitle, pendingTaskWorkMinutes, selectedMode]);

  // Keyboard navigation inside the Mode Selection Modal
  useEffect(() => {
    if (!isModeModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsModeModalOpen(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) {
          handleConfirmAdd('queue');
        } else {
          handleConfirmAdd('start');
        }
      } else if (e.key >= '1' && e.key <= '9') {
        const idx = parseInt(e.key, 10) - 1;
        if (modes[idx]) {
          setModalSelectedModeId(modes[idx].id);
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        const curIdx = modes.findIndex((m) => m.id === modalSelectedModeId);
        const nextIdx = (curIdx + 1) % modes.length;
        setModalSelectedModeId(modes[nextIdx].id);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const curIdx = modes.findIndex((m) => m.id === modalSelectedModeId);
        const prevIdx = (curIdx - 1 + modes.length) % modes.length;
        setModalSelectedModeId(modes[prevIdx].id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleConfirmAdd, isModeModalOpen, modalSelectedModeId, modes]);

  const handleToggle = (task: TaskItem) => {
    const isNowCompleted = !task.completed;
    if (isNowCompleted) {
      confetti({
        particleCount: 24,
        spread: 50,
        origin: { y: 0.75 },
        colors: ['#38bdf8', '#34d399', '#facc15', '#a855f7'],
        ticks: 120,
        gravity: 1.2,
      });
    }
    onUpdateTask({
      ...task,
      completed: isNowCompleted,
      completedAt: isNowCompleted ? new Date().toISOString() : undefined,
    }, task);
  };

  const removeSpazioLink = (task: TaskItem) => {
    if (!confirm(`Remove “${task.title}” from its Spazio project?`)) return;
    const updated = { ...task };
    delete updated.spazioProjectId;
    onUpdateTask(updated, task);
  };

  const handleSaveEdit = (task: TaskItem) => {
    if (!editTitle.trim() || !editingTask) return;
    const parsed = parseInt(editEstimate, 10);
    const estimateMinutes =
      Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 1440) : undefined;
    const parsedCount = parseInt(editTargetCount, 10);
    const targetCount = Number.isFinite(parsedCount) && parsedCount > 0 ? Math.min(parsedCount, 10000) : undefined;
    onUpdateTask({
      ...task,
      // The input shows the clean title; re-attach the note's date suffix so
      // the edit updates the same Obsidian note instead of renaming it.
      title: preserveDateSuffix(task.title, editTitle.trim()),
      estimateMinutes,
      ...(targetCount !== undefined ? { targetCount, targetCountLabel: task.targetCountLabel || 'questions' } : { targetCount: undefined }),
    }, editingTask);
    setEditingTask(null);
  };

  const todayKey = localDayKey(new Date());
  const goalMinutes = dailyGoalMinutes && dailyGoalMinutes > 0 ? dailyGoalMinutes : 120;
  const goalSessions = (sessions || []).filter((s) => s.countTowardStats && (s.status === 'completed' || s.status === 'cancelled'));
  const todayMins = minutesOnDay(goalSessions, todayKey);

  // Estimated vs attributed-actual chip for a task row (+ question target).
  const renderEstActual = (task: TaskItem) => {
    const est = task.estimateMinutes;
    const actual = task.controlMinutes || 0;
    const density = task.targetCount != null && est ? checkQuestionDensity(task.targetCount, task.targetCountLabel, est) : null;
    if (!est && actual <= 0 && task.targetCount == null) return null;
    const over = !!est && actual > est;
    return (
      <span
        className="inline-flex items-center font-mono text-[10px] shrink-0"
        style={{ color: currentTheme.textMuted }}
        title={
          est && actual > 0
            ? `Estimated ${est}m · ${actual}m controlled so far`
            : est
              ? `Estimated ${est}m`
              : `${actual}m controlled so far`
        }
      >
        {task.targetCount != null ? <span className={density ? 'text-amber-500 font-bold' : ''}>{task.doneCount || 0}/{task.targetCount} {task.targetCountLabel || 'items'}</span> : null}
        {task.targetCount != null && (est || actual > 0) ? <span className="opacity-50">&nbsp;·&nbsp;</span> : null}
        {est ? <span>est {est}m</span> : null}
        {est && actual > 0 ? <span className="opacity-50">&nbsp;·&nbsp;</span> : null}
        {actual > 0 ? (
          <span style={{ color: over ? '#f59e0b' : '#10b981' }}>{actual}m</span>
        ) : null}
        {density ? <span className="text-amber-500">&nbsp;⚠ dense</span> : null}
      </span>
    );
  };

  // Split tasks
  const uncompleted = tasks.filter((t) => !t.completed);
  const completed = tasks.filter((t) => t.completed);

  const inProgressTask = uncompleted[0] || null;
  const upNextTasks = uncompleted;

  // Spaced-repetition reviews due today or earlier.
  const dueForReview = dueReviews(tasks, todayKey);
  const GRADES: { label: string; quality: 1 | 3 | 4 | 5 }[] = [
    { label: 'Again', quality: 1 },
    { label: 'Hard', quality: 3 },
    { label: 'Good', quality: 4 },
    { label: 'Easy', quality: 5 },
  ];
  const gradeTask = (task: TaskItem, quality: 1 | 3 | 4 | 5) => {
    onUpdateTask({ ...task, review: gradeReview(task.review, quality, todayKey) }, task);
  };

  const reorderTask = (sourceId: string, targetId: string, after: boolean) => {
    if (sourceId === targetId) return;
    const list = [...uncompleted];
    const sourceIndex = list.findIndex((task) => task.id === sourceId);
    if (sourceIndex < 0 || !list.some((task) => task.id === targetId)) return;
    const [moved] = list.splice(sourceIndex, 1);
    const targetIndex = list.findIndex((task) => task.id === targetId);
    list.splice(targetIndex + (after ? 1 : 0), 0, moved);
    onReorderTasks([...list, ...completed]);
  };

  const dragProps = (task: TaskItem) => ({
    draggable: editingTaskId !== task.id,
    onDragStart: (event: React.DragEvent<HTMLDivElement>) => {
      setDraggedTaskId(task.id);
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', task.id);
    },
    onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
      if (!draggedTaskId || draggedTaskId === task.id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const rect = event.currentTarget.getBoundingClientRect();
      const after = event.clientY >= rect.top + rect.height / 2;
      setDropTarget((prev) => prev?.id === task.id && prev.after === after ? prev : { id: task.id, after });
    },
    onDrop: (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      if (draggedTaskId) reorderTask(draggedTaskId, task.id, event.clientY >= rect.top + rect.height / 2);
      setDraggedTaskId(null);
      setDropTarget(null);
    },
    onDragEnd: () => { setDraggedTaskId(null); setDropTarget(null); },
  });

  const dragHandle = (task: TaskItem) => (
    <button
      type="button"
      className="shrink-0 cursor-grab active:cursor-grabbing opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
      style={{ color: currentTheme.textMuted }}
      title="Drag to reorder; use arrow keys to move"
      aria-label={`Reorder ${stripDateSuffix(task.title)}`}
      onKeyDown={(event) => {
        const index = uncompleted.findIndex((item) => item.id === task.id);
        const target = event.key === 'ArrowUp' ? uncompleted[index - 1] : event.key === 'ArrowDown' ? uncompleted[index + 1] : undefined;
        if (target) {
          event.preventDefault();
          reorderTask(task.id, target.id, event.key === 'ArrowDown');
        }
      }}
    >
      <GripVertical className="w-4 h-4" />
    </button>
  );

  const dropStyle = (id: string) => dropTarget?.id === id
    ? { boxShadow: `inset 0 ${dropTarget.after ? '-3px' : '3px'} 0 ${currentTheme.accent}` }
    : undefined;

  // ── Time-based greeting ─────────────────────────────────────────────────────
  const getGreeting = () => {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'Good Morning';
    if (h >= 12 && h < 17) return 'Good Afternoon';
    if (h >= 17 && h < 22) return 'Good Evening';
    return 'Night Owl Mode';
  };
  const dateStr = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  return (
    <div className="control-scroll-under-toolbar flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden select-none">
      <div className="control-scroll-inset flex-1 flex flex-col p-6 sm:p-8 lg:overflow-y-auto max-w-6xl mx-auto w-full min-w-0 space-y-6">
        <header className="window-drag-region space-y-3">
          <div className="task-hero">
            <p className="control-eyebrow">{dateStr}</p>
            <h1 className="task-hero-title">
              {`${getGreeting()}, ${(userName || 'IBODULLO').replace(/[^a-zA-Z]+$/i, '').split(' ')[0] || 'Ibodullo'}.`}
            </h1>
            <p className="text-xs font-medium" style={{ color: currentTheme.textSecondary }}>
              {todayMins} / {goalMinutes} min focused · {completed.length} tasks done
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onOpenPlanner && <button onClick={() => onOpenPlanner()} className="control-quiet-button"><Calendar size={15} aria-hidden="true" /> Plan my day</button>}
            {obsidianConfig?.enabled && <button onClick={handleManualSyncObsidian} disabled={isSyncingObsidian} className="control-quiet-button"><FolderSync size={15} className={isSyncingObsidian ? 'animate-spin' : ''} aria-hidden="true" />{obsidianFeedback || (isSyncingObsidian ? 'Syncing…' : 'Sync Obsidian')}</button>}
          </div>
        </header>

        {/* Task creation */}
        <form onSubmit={handleCreate} data-onboarding-target="task-creator" className="relative flex items-center">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Add a task…" aria-label="New task"
            className="w-full pl-4 pr-64 py-3.5 rounded-2xl liquid-glass-input text-sm outline-none shadow-lg font-medium"
            style={{ color: currentTheme.textPrimary }}
          />

          {/* Quick mode cycle pill in input bar */}
          <div className="absolute right-28 flex items-center">
            <button
              type="button"
              onClick={() => {
                const nextIdx = (modes.findIndex((m) => m.id === selectedModeId) + 1) % modes.length;
                setSelectedModeId(modes[nextIdx].id);
              }}
              className="flex items-center space-x-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold liquid-glass border hover:scale-[1.02] transition-all cursor-pointer"
              style={{
                borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.1)',
                color: selectedMode.color || currentTheme.textPrimary,
              }}
              title="Click to cycle default mode (or press Enter when adding task to choose mode)"
            >
              <DynamicIcon name={selectedMode.icon || 'Shield'} className="w-3 h-3" />
              <span className="hidden sm:inline font-bold">{selectedMode.name}</span>
            </button>
          </div>

          <button
            type="submit"
            disabled={!newTitle.trim()}
            className="absolute right-2 px-4 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-30 disabled:pointer-events-none cursor-pointer shadow-md flex items-center space-x-1.5"
            style={{
              backgroundColor: currentTheme.accent,
              color: currentTheme.accentText,
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Task</span>
          </button>
        </form>

        {notesPanel}

        {/* SECTION 1b: DUE FOR REVIEW (spaced repetition) */}
        {dueForReview.length > 0 && (
          <details className="space-y-3">
            <summary className="cursor-pointer text-xs font-semibold" style={{ color: currentTheme.textSecondary }}>Reviews due ({dueForReview.length})</summary>
            <div className="flex items-center justify-between">
              <span
                className="text-xs font-mono uppercase tracking-widest font-semibold"
                style={{ color: currentTheme.textSecondary }}
              >
                DUE FOR REVIEW ({dueForReview.length})
              </span>
              <span
                className="text-[11px] font-mono"
                style={{ color: currentTheme.textMuted }}
              >
                grade honestly — intervals adapt
              </span>
            </div>

            <div className="space-y-2">
              {dueForReview.map((task) => {
                const overdue = (task.review?.dueDay || '') < todayKey;
                return (
                  <div
                    key={task.id}
                    className="p-3.5 rounded-2xl liquid-glass-card border space-y-2.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <RotateCcw className="w-3.5 h-3.5 shrink-0 text-violet-500" />
                      <span
                        className="text-sm font-semibold truncate flex-1"
                        style={{ color: currentTheme.textPrimary }}
                      >
                        {stripDateSuffix(task.title)}
                      </span>
                      <span
                        className={`text-[10px] font-mono shrink-0 ${overdue ? 'text-amber-500 font-bold' : ''}`}
                        style={overdue ? undefined : { color: currentTheme.textMuted }}
                      >
                        {overdue ? 'overdue' : 'due today'} · ×{task.review?.reps || 0}
                      </span>
                      <button
                        onClick={() => onStartControlWithTask(task)}
                        disabled={isStartingSession}
                        className="px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center space-x-1 shrink-0 disabled:opacity-50 disabled:cursor-wait"
                        style={{
                          backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
                          color: currentTheme.textPrimary,
                        }}
                        title="Start a control session on this review"
                      >
                        <Play className="w-2.5 h-2.5 fill-current" />
                        <span>Review</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {GRADES.map((g) => (
                        <button
                          key={g.label}
                          onClick={() => gradeTask(task, g.quality)}
                          className="flex-1 px-2 py-1.5 rounded-xl liquid-glass border text-[11px] font-bold transition-all hover:scale-[1.02] active:scale-95 cursor-pointer"
                          style={{ color: currentTheme.textSecondary }}
                          title={`Grade: ${g.label}`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </details>
        )}

        {/* SECTION 2: QUEUED TASKS (UP NEXT) */}
        {true && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span 
                className="text-xs font-mono uppercase tracking-widest font-semibold"
                style={{ color: currentTheme.textSecondary }}
              >
                TASKS ({upNextTasks.length})
              </span>
            </div>

            <div className="space-y-2">
              {upNextTasks.map((task) => (
                <div
                  key={task.id}
                  id={`control-task-${task.id}`}
                  tabIndex={-1}
                  {...dragProps(task)}
                  className="p-3.5 rounded-2xl liquid-glass-card flex items-center justify-between transition-all group cursor-grab active:cursor-grabbing focus:outline-2 focus:outline-sky-400"
                  style={{ ...dropStyle(task.id), opacity: draggedTaskId === task.id ? 0.5 : 1 }}
                >
                  <div className="flex items-center space-x-3 flex-1 min-w-0">
                    {dragHandle(task)}
                    <button
                      onClick={() => handleToggle(task)}
                      className="w-5 h-5 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0"
                      style={{ borderColor: isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)' }}
                      title="Mark Done"
                    >
                      <Circle className="w-3.5 h-3.5 text-transparent hover:text-emerald-500" />
                    </button>

                    {editingTaskId === task.id ? (
                      <div className="flex-1 flex items-center gap-2 min-w-0">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onBlur={() => handleSaveEdit(task)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSaveEdit(task)}
                          autoFocus
                          className="flex-1 bg-transparent text-sm font-semibold outline-none border-b border-sky-500 min-w-0"
                          style={{ color: currentTheme.textPrimary }}
                        />
                        <input
                          type="number"
                          min="1"
                          max="1440"
                          value={editEstimate}
                          onChange={(e) => setEditEstimate(e.target.value)}
                          onBlur={() => handleSaveEdit(task)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSaveEdit(task)}
                          placeholder="est m"
                          className="w-14 bg-transparent text-xs font-mono outline-none border-b border-sky-500 text-center shrink-0"
                          style={{ color: currentTheme.textPrimary }}
                          title="Estimated minutes for this task"
                        />
                        <input
                          type="number"
                          min="1"
                          max="10000"
                          value={editTargetCount}
                          onChange={(e) => setEditTargetCount(e.target.value)}
                          onBlur={() => handleSaveEdit(task)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSaveEdit(task)}
                          placeholder="Qs"
                          className="w-14 bg-transparent text-xs font-mono outline-none border-b border-emerald-500 text-center shrink-0"
                          style={{ color: currentTheme.textPrimary }}
                          title="Question/item target (e.g. 50)"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center space-x-2 flex-1 min-w-0">
                        <span
                          onDoubleClick={() => {
                            setEditingTask(task);
                            setEditTitle(stripDateSuffix(task.title));
                            setEditEstimate(task.estimateMinutes?.toString() || '');
                            setEditTargetCount(task.targetCount?.toString() || '');
                          }}
                          className="min-w-0 wrap-anywhere text-sm font-semibold cursor-pointer hover:opacity-80"
                          style={{ color: currentTheme.textPrimary }}
                          title="Double click to edit"
                        >
                          {stripDateSuffix(task.title)}
                        </span>

                        {dueForReview.some((review) => review.id === task.id) && <span className="text-xs text-violet-500 shrink-0">Review due</span>}

                      </div>
                    )}
                  </div>

                  {/* Actions: Reorder, Fast Control, Delete */}
                  <div className="flex items-center space-x-1 pl-3 shrink-0">

                    <button
                      onClick={() => {
                        const targetMode = task.modeId ? modes.find((m) => m.id === task.modeId) || selectedMode : selectedMode;
                        onStartStandaloneSession(targetMode, [task.id]);
                      }}
                      disabled={isStartingSession}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center space-x-1 disabled:opacity-50 disabled:cursor-wait"
                      style={{
                        backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
                        color: currentTheme.textPrimary,
                      }}
                      title={
                        (task.cyclesCompleted || 0) > 0 && task.cycles
                          ? `Resume — ${task.cyclesCompleted}/${task.cycles} cycles done, starting at cycle ${(task.cyclesCompleted || 0) + 1}`
                          : 'Control on this task next'
                      }
                    >
                      <Play className="w-2.5 h-2.5 fill-current" />
                      <span>Start</span>
                    </button>

                    {onOpenPlanner && task.source !== 'calendar' && <button type="button" onClick={() => onOpenPlanner(task.id)} className="control-quiet-button" aria-label={`Schedule ${stripDateSuffix(task.title)} in Planner`} title="Schedule in Planner"><Calendar size={14} /><span>Schedule</span></button>}

                    <details className="task-row-options relative">
                      <summary aria-label={`More options for ${stripDateSuffix(task.title)}`} className="cursor-pointer px-2 py-1 text-lg leading-none">···</summary>
                      <div className="task-row-menu">
                        {task.spazioProjectId && (
                          <button type="button" className="control-quiet-button" onClick={() => removeSpazioLink(task)}>Remove Spazio link</button>
                        )}
                        <button type="button" className="control-quiet-button" onClick={() => { setEditingTask(task); setEditTitle(stripDateSuffix(task.title)); setEditEstimate(task.estimateMinutes?.toString() || ''); setEditTargetCount(task.targetCount?.toString() || ''); }}>Edit task</button>
                        {task.modeId && (() => {
                          const tMode = modes.find((m) => m.id === task.modeId);
                          if (!tMode) return null;
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTaskForModeChange(task);
                              }}
                              className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md text-[10px] font-mono border transition-all hover:scale-105 cursor-pointer shrink-0"
                              style={{
                                backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                                borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
                                color: tMode.color || currentTheme.accent,
                              }}
                              title="Assigned mode (click to switch)"
                            >
                              <DynamicIcon name={tMode.icon || 'Shield'} className="w-2.5 h-2.5" />
                              <span>{tMode.name}</span>
                            </button>
                          );
                        })()}
                        {typeof task.cycles === 'number' && task.cycles > 1 && (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono shrink-0 text-sky-400"
                            style={{
                              backgroundColor: isDark ? 'rgba(56,189,248,0.12)' : 'rgba(56,189,248,0.12)',
                            }}
                            title={
                              (task.cyclesCompleted || 0) > 0
                                ? `${task.cyclesCompleted}/${task.cycles} control blocks done — starting resumes at cycle ${(task.cyclesCompleted || 0) + 1}`
                                : `${task.cycles} control blocks — chosen when this task was created`
                            }
                          >
                            {(task.cyclesCompleted || 0) > 0
                              ? `${task.cyclesCompleted}/${task.cycles} ✓`
                              : `×${task.cycles}`}
                          </span>
                        )}
                        {renderEstActual(task)}
                        {task.review && (
                          <span
                            className="font-mono text-[10px] shrink-0 text-violet-500"
                            title={`Repeats every ${task.review.intervalDays}d`}
                          >
                            ↻
                          </span>
                        )}                    {!task.review && (
                      <button
                        onClick={() => onUpdateTask(startReviewing(task, todayKey), task)}
                        className="p-1.5 rounded-lg transition-colors cursor-pointer"
                        style={{ color: currentTheme.textMuted }}
                        title="Repeat as a review task (spaced repetition)"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      onClick={() => onDeleteTask(task.id)}
                      className="p-1.5 rounded-lg hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      style={{ color: currentTheme.textMuted }}
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                      </div>
                    </details>
                  </div>
                </div>
              ))}

              {upNextTasks.length === 0 && !inProgressTask && (
                <div 
                  className="p-8 rounded-3xl liquid-glass text-center text-xs font-mono"
                  style={{ color: currentTheme.textMuted }}
                >
                  No tasks queued for today. Add a new task above to get started!
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 3: COMPLETED TASKS */}
        {completed.length > 0 && (
          <details className="space-y-3 pt-2">
            <summary className="cursor-pointer text-xs font-mono uppercase tracking-widest text-emerald-500 font-semibold">
              Completed ({completed.length})
            </summary>
            <button onClick={onClearCompletedTasks} className="control-quiet-button"><Trash2 size={15} aria-hidden="true" /> Clear completed</button>

            <div className="space-y-1.5">
              {completed.map((task) => (
                <div
                  key={task.id}
                  id={`control-task-${task.id}`}
                  tabIndex={-1}
                  className="p-3 rounded-2xl liquid-glass flex items-center justify-between opacity-60 hover:opacity-100 transition-opacity focus:outline-2 focus:outline-sky-400"
                >
                  <div className="flex items-center space-x-3 flex-1 min-w-0">
                    <button
                      onClick={() => handleToggle(task)}
                      className="text-emerald-500 hover:opacity-50 transition-opacity cursor-pointer shrink-0"
                      title="Reopen task"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                    </button>
                    <span 
                      className="text-sm font-semibold line-through truncate flex-1"
                      style={{ color: currentTheme.textMuted }}
                    >
                      {stripDateSuffix(task.title)}
                    </span>
                  </div>

                  {task.spazioProjectId && (
                    <button type="button" className="control-quiet-button" onClick={() => removeSpazioLink(task)}>Remove Spazio link</button>
                  )}
                  <button
                    onClick={() => onDeleteTask(task.id)}
                    className="p-1.5 hover:text-rose-500 transition-colors cursor-pointer"
                    style={{ color: currentTheme.textMuted }}
                    title="Delete record"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      {/* =========================================================================
          MODE SELECTION MODAL ON TASK CREATION (Triggered on Enter)
          ========================================================================= */}
      {isModeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none">
          {/* Backdrop */}
          <div 
            onClick={() => setIsModeModalOpen(false)} 
            className="absolute inset-0 bg-transparent transition-opacity animate-in fade-in duration-200" 
          />

          {/* Modal Container */}
          <div
            className="relative w-full max-w-xl p-6 sm:p-7 rounded-3xl border shadow-2xl z-10 space-y-5 animate-modal-in"
            style={{
              backgroundColor: isDark ? '#0f111c' : '#ffffff',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
            }}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between">
              <div className="space-y-1">
                <div className="flex items-center space-x-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
                  <span 
                    className="text-xs font-mono font-bold uppercase tracking-wider text-sky-500"
                  >
                    SELECT CONTROL MODE
                  </span>
                </div>
                <h2 
                  className="text-lg font-bold"
                  style={{ color: currentTheme.textPrimary }}
                >
                  Choose How to Accomplish This Task
                </h2>
              </div>
              <button
                onClick={() => setIsModeModalOpen(false)}
                className="p-1.5 rounded-xl hover:opacity-70 transition-opacity cursor-pointer"
                style={{ color: currentTheme.textSecondary }}
                title="Cancel (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Task Title Pill */}
            <div 
              className="px-4 py-3 rounded-2xl liquid-glass border flex items-center space-x-2.5"
              style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
            >
              <Sparkles className="w-4 h-4 text-sky-500 shrink-0" />
              <span 
                className="text-sm font-semibold truncate flex-1"
                style={{ color: currentTheme.textPrimary }}
              >
                {pendingTaskTitle}
              </span>
            </div>

            {/* Modes Cards Grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono" style={{ color: currentTheme.textSecondary }}>
                <span>AVAILABLE MODES</span>
                <span className="flex items-center gap-2">
                  <span className="hidden sm:inline">Press keys [1 - {Math.min(9, modes.length)}] or arrows</span>
                  <ModeViewToggle view={modePickerView} onChange={setModePickerView} theme={theme} />
                </span>
              </div>

              <div className={modePickerView === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[300px] overflow-y-auto pr-1' : 'space-y-1.5 max-h-[300px] overflow-y-auto pr-1'}>
                {modePickerEntries.map(({ label, m, idx }) => {
                  const isSelected = m.id === modalSelectedModeId;
                  return (
                    <React.Fragment key={m.id}>
                      {label && (
                        <div
                          className="sm:col-span-2 text-[10px] font-mono font-bold uppercase tracking-widest pt-1.5"
                          style={{ color: currentTheme.textMuted }}
                        >
                          {label}
                        </div>
                      )}
                      {modePickerView === 'grid' ? (                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setModalSelectedModeId(m.id)}
                      className={`p-3.5 rounded-2xl text-left transition-all cursor-pointer border relative group ${
                        isSelected
                          ? isDark
                            ? 'bg-sky-500/15 border-sky-400 shadow-[0_0_15px_rgba(56,189,248,0.25)] ring-1 ring-sky-400/50'
                            : 'bg-sky-50 border-sky-500 shadow-md ring-1 ring-sky-500/40'
                          : 'liquid-glass border hover:scale-[1.01]'
                      }`}
                      style={{
                        borderColor: isSelected
                          ? undefined
                          : isDark
                          ? 'rgba(255,255,255,0.08)'
                          : 'rgba(0,0,0,0.06)',
                      }}
                    >
                      {/* Top Row: Icon, Name, Key Badge */}
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center space-x-2">
                          <span 
                            className="p-1 rounded-lg"
                            style={{ 
                              backgroundColor: `${m.color || '#38bdf8'}20`, 
                              color: m.color || '#38bdf8' 
                            }}
                          >
                            <DynamicIcon name={m.icon || 'Shield'} className="w-3.5 h-3.5" />
                          </span>
                          <span 
                            className="text-xs font-bold truncate"
                            style={{ color: isSelected ? undefined : currentTheme.textPrimary }}
                          >
                            {m.name}
                          </span>
                        </div>

                        <div className="flex items-center space-x-1.5">
                          {idx < 9 && (
                            <kbd 
                              className="text-[10px] font-mono px-1.5 py-0.2 rounded liquid-glass opacity-70"
                              style={{ color: currentTheme.textSecondary }}
                            >
                              {idx + 1}
                            </kbd>
                          )}
                          <span 
                            className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                              isSelected ? 'border-sky-500 bg-sky-500 text-white' : 'border-zinc-500/40'
                            }`}
                          >
                            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                        </div>
                      </div>

                      {/* Mode Details */}
                      <div className="flex items-center space-x-2 text-[11px] font-mono opacity-80" style={{ color: currentTheme.textSecondary }}>
                        <span>{modeGroupLabel(m.folderId) || 'Ungrouped'}</span>
                        <span>·</span>
                        <span>{m.blocklist.length + (m.blockedApps?.length || 0)} blocked</span>
                      </div>
                    </button>
                      ) : (
                      <button
                        type="button"
                        onClick={() => setModalSelectedModeId(m.id)}
                        className={`w-full p-2.5 rounded-xl flex items-center gap-2.5 text-left transition-all cursor-pointer border ${
                          isSelected
                            ? isDark
                              ? 'bg-sky-500/15 border-sky-400'
                              : 'bg-sky-50 border-sky-500'
                            : 'liquid-glass border'
                        }`}
                        style={{
                          borderColor: isSelected
                            ? undefined
                            : isDark
                            ? 'rgba(255,255,255,0.08)'
                            : 'rgba(0,0,0,0.06)',
                        }}
                      >
                        <span
                          className="p-1 rounded-lg shrink-0"
                          style={{
                            backgroundColor: `${m.color || '#38bdf8'}20`,
                            color: m.color || '#38bdf8',
                          }}
                        >
                          <DynamicIcon name={m.icon || 'Shield'} className="w-3.5 h-3.5" />
                        </span>
                        <span className="flex-1 min-w-0">
                          <span
                            className="text-xs font-bold block truncate"
                            style={{ color: currentTheme.textPrimary }}
                          >
                            {m.name}
                          </span>
                          <span
                            className="text-[11px] font-mono opacity-70"
                            style={{ color: currentTheme.textSecondary }}
                          >
                            {modeGroupLabel(m.folderId) || 'Ungrouped'} · {m.blocklist.length + (m.blockedApps?.length || 0)} blocked
                          </span>
                        </span>
                        {idx < 9 && (
                          <kbd
                            className="text-[10px] font-mono px-1.5 py-0.2 rounded liquid-glass opacity-70 shrink-0"
                            style={{ color: currentTheme.textSecondary }}
                          >
                            {idx + 1}
                          </kbd>
                        )}
                        <span
                          className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected ? 'border-sky-500 bg-sky-500 text-white' : 'border-zinc-500/40'
                          }`}
                        >
                          {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                      </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Time and cycles for this task (chosen here, stored on the task) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {([
                { label: 'Focus', hint: 'Minutes per control block.', value: pendingTaskWorkMinutes, set: setPendingTaskWorkMinutes, min: 1, max: 180, fallback: DEFAULT_WORK_MINUTES },
                { label: 'Break', hint: 'Minutes between blocks.', value: pendingTaskBreakMinutes, set: setPendingTaskBreakMinutes, min: 0, max: 60, fallback: DEFAULT_BREAK_MINUTES },
                { label: 'Cycles', hint: 'How many blocks run.', value: pendingTaskCycles, set: setPendingTaskCycles, min: 1, max: 12, fallback: DEFAULT_CYCLES },
              ] as const).map((field) => (
                <div
                  key={field.label}
                  className="px-3 py-2.5 rounded-2xl liquid-glass border"
                  style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
                >
                  <span className="text-xs font-bold block" style={{ color: currentTheme.textPrimary }}>
                    {field.label === 'Cycles' ? field.label : `${field.label} (min)`}
                  </span>
                  <span className="text-[11px] block mb-2" style={{ color: currentTheme.textSecondary }}>
                    {field.hint}
                  </span>
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => field.set((c) => Math.max(field.min, c - 1))}
                      disabled={field.value <= field.min}
                      className="w-7 h-7 rounded-xl liquid-glass border text-sm font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-30"
                      style={{ color: currentTheme.textPrimary }}
                      title={`Less ${field.label.toLowerCase()}`}
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={field.min}
                      max={field.max}
                      value={field.value}
                      onChange={(e) => field.set(Math.max(field.min, Math.min(field.max, parseInt(e.target.value, 10) || field.fallback)))}
                      className="w-14 bg-transparent text-sm font-mono font-bold text-center outline-none"
                      style={{ color: currentTheme.textPrimary }}
                    />
                    <button
                      type="button"
                      onClick={() => field.set((c) => Math.min(field.max, c + 1))}
                      disabled={field.value >= field.max}
                      className="w-7 h-7 rounded-xl liquid-glass border text-sm font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-30"
                      style={{ color: currentTheme.textPrimary }}
                      title={`More ${field.label.toLowerCase()}`}
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Modal Bottom Actions */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t"
              style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
            >
              <div className="text-[11px] font-mono" style={{ color: currentTheme.textSecondary }}>
                <span>Press </span>
                <kbd className="px-1.5 py-0.5 liquid-glass rounded font-bold">Enter</kbd>
                <span> to start immediately</span>
              </div>

              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleConfirmAdd('queue')}
                  className="flex-1 sm:flex-initial px-4 py-2.5 rounded-2xl liquid-glass border text-xs font-semibold hover:opacity-85 transition-all cursor-pointer flex items-center justify-center space-x-1.5"
                  style={{ color: currentTheme.textPrimary }}
                  title="Add to queue with this mode (Shift+Enter)"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add to Queue</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleConfirmAdd('start')}
                  className="flex-1 sm:flex-initial px-5 py-2.5 rounded-2xl text-xs font-bold transition-all active:scale-95 shadow-lg cursor-pointer flex items-center justify-center space-x-1.5"
                  style={{
                    backgroundColor: currentTheme.accent,
                    color: currentTheme.accentText,
                  }}
                  title="Start control session now (Enter)"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Start Control Now</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TASK MODE REASSIGNMENT MODAL (Triggered when clicking a task's mode badge)
          ========================================================================= */}
      {taskForModeChange && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none">
          <div 
            onClick={() => setTaskForModeChange(null)} 
            className="absolute inset-0 bg-transparent transition-opacity animate-in fade-in duration-200" 
          />

          <div
            className="relative w-full max-w-md p-6 rounded-3xl border shadow-2xl z-10 space-y-4 animate-modal-in"
            style={{
              backgroundColor: isDark ? '#0f111c' : '#ffffff',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
            }}
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-sky-500">
                  CHANGE MODE
                </span>
                <h3 className="text-sm font-bold truncate max-w-[280px]" style={{ color: currentTheme.textPrimary }}>
                  {taskForModeChange.title}
                </h3>
              </div>
              <button
                onClick={() => setTaskForModeChange(null)}
                className="p-1 hover:opacity-70 cursor-pointer"
                style={{ color: currentTheme.textSecondary }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
              {(() => {
                let prevLabel: string | null = null;
                return orderedModes.map((m) => {
                  const label = modeGroupLabel(m.folderId);
                  const showLabel = showFolderLabels && label !== prevLabel;
                  prevLabel = label;
                  const isSelected = (taskForModeChange.modeId || selectedModeId) === m.id;
                  return (
                    <React.Fragment key={m.id}>
                      {showLabel && (
                        <div
                          className="text-[10px] font-mono font-bold uppercase tracking-widest pt-1.5"
                          style={{ color: currentTheme.textMuted }}
                        >
                          {label}
                        </div>
                      )}                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onUpdateTask({ ...taskForModeChange, modeId: m.id }, taskForModeChange);
                      setTaskForModeChange(null);
                    }}
                    className={`w-full p-3 rounded-2xl flex items-center justify-between text-left transition-all cursor-pointer border ${
                      isSelected
                        ? isDark
                          ? 'bg-sky-500/15 border-sky-400 text-sky-400'
                          : 'bg-sky-50 border-sky-500 text-sky-900'
                        : 'liquid-glass border hover:scale-[1.01]'
                    }`}
                    style={{
                      borderColor: isSelected ? undefined : isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                    }}
                  >
                    <div className="flex items-center space-x-2.5">
                      <span
                        className="p-1.5 rounded-xl"
                        style={{ backgroundColor: `${m.color || '#38bdf8'}20`, color: m.color || '#38bdf8' }}
                      >
                        <DynamicIcon name={m.icon || 'Shield'} className="w-4 h-4" />
                      </span>
                      <div>
                        <span className="text-xs font-bold block" style={{ color: currentTheme.textPrimary }}>
                          {m.name}
                        </span>
                        <span className="text-[11px] font-mono opacity-70" style={{ color: currentTheme.textSecondary }}>
                          {modeGroupLabel(m.folderId) || 'Ungrouped'} · {m.blocklist.length + (m.blockedApps?.length || 0)} blocked
                        </span>
                      </div>
                    </div>

                    {isSelected && (
                      <span className="w-5 h-5 rounded-full bg-sky-500 text-white flex items-center justify-center">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                    )}
                    </button>
                    </React.Fragment>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
