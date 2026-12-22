import { priorityQueue, queuePriorities, taskQueuePriority } from '../services/taskPriorityQueue';
import { useModalFocus } from '../hooks/useModalFocus';
import React, { useState, useEffect, useCallback, useLayoutEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  Plus, Check, Trash2, GripVertical, Play, CheckCircle2,
  Shield, X, Sparkles, Layers, Calendar,
  ChevronDown, FolderSync, Flame, Target, RotateCcw, Pencil, Flag
} from 'lucide-react';
import { TaskItem, StudyMode, ModeFolder, ThemeId, ObsidianConfig, ControlSession, GoogleTaskSyncStatus } from '../types';
import { THEMES } from '../styles/themes';
import { DEFAULT_BLOCKLIST } from '../services/defaultData';
import { DynamicIcon } from './DynamicIcon';
import { obsidianService } from '../services/obsidian';
import { stripDateSuffix } from '../services/taskTitles';
import { groupModesByFolder } from '../services/modeFolders';
import { countsTowardStats, localDayKey, minutesOnDay } from '../services/progress';
import { clampCycles, DEFAULT_WORK_MINUTES, DEFAULT_BREAK_MINUTES, DEFAULT_CYCLES, checkQuestionDensity } from '../services/sessionFlow';
import { dueReviews, gradeReview, startReviewing } from '../services/reviews';
import { ModeViewToggle } from './ModeViewToggle';
import { useModeViewPref } from './useModeViewPref';
import { TaskEditor } from './TaskEditor';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';

interface TasksViewProps {
  tasks: TaskItem[];
  googleTasks?: GoogleTaskSyncStatus;
  taskNavigation?: { taskId: string } | null;
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  sessions?: ControlSession[];
  dailyGoalMinutes?: number;
  obsidianConfig?: ObsidianConfig;
  onAddTask: (title: string, modeId?: string, cycles?: number, workMinutes?: number, breakMinutes?: number, destination?: TaskItem['googleTask']) => TaskItem;
  onUpdateTask: (task: TaskItem, expected: TaskItem) => boolean;
  onDeleteTask: (taskId: string) => void;
  onReorderTasks: (sourceId: string, priority: 'high' | 'medium' | 'low', targetId?: string, after?: boolean) => void;
  onClearCompletedTasks: () => void;
  onStartControlWithTask: (task: TaskItem, modeOverride?: StudyMode) => void;
  /** True while auth/blocking is starting; prevents duplicate start flows. */
  isStartingSession?: boolean;
  onOpenPlanner?: (taskId?: string) => void;
  theme: ThemeId;
  reducedMotion?: boolean;
  onObsidianSynced?: (at: string) => void;
}

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  googleTasks,
  taskNavigation,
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
  isStartingSession = false,
  onOpenPlanner,
  theme,
  reducedMotion,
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
  const googleDestination = defaultGoogleTaskDestination(googleTasks);
  const [composerMode, setComposerMode] = useState<{
    // Undefined follows the default selection. Null is an explicit No Mode choice.
    modeId?: string | null;
    cycles?: number;
    workMinutes?: number;
    breakMinutes?: number;
  }>({});
  const previousComposerModeId = useRef<string | undefined>(undefined);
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
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const [queueAnnouncement, setQueueAnnouncement] = useState('');
  const previousPositions = useRef(new Map<string, number>());
  const cancelTaskDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelTaskDrag.current?.(), []);
  const [modePickerView, setModePickerView] = useModeViewPref();

  // Mode Selection Modal state for adding task
  const [isModeModalOpen, setIsModeModalOpen] = useState(false);
  const taskSettingsRef = useModalFocus(isModeModalOpen);
  const [modalSelectedModeId, setModalSelectedModeId] = useState<string>();
  // Time and cycles chosen for the task being written (per-task, not per-mode).
  const [pendingTaskCycles, setPendingTaskCycles] = useState<number>(DEFAULT_CYCLES);
  const [pendingTaskWorkMinutes, setPendingTaskWorkMinutes] = useState<number>(DEFAULT_WORK_MINUTES);
  const [pendingTaskBreakMinutes, setPendingTaskBreakMinutes] = useState<number>(DEFAULT_BREAK_MINUTES);

  const selectedMode = composerMode.modeId === null
    ? undefined
    : modes.find((m) => m.id === composerMode.modeId) ?? modes[0];
  const selectedModeName = selectedMode?.name ?? 'No Mode';

  // Folder-grouped mode ordering for the pickers (flat key order untouched).
  const folderNameById = new Map((modeFolders || []).map((f) => [f.id, f.name]));
  const showFolderLabels = (modeFolders?.length || 0) > 0;
  const presetGroups = groupModesByFolder(modes, modeFolders || []);
  const orderedModes = presetGroups.flatMap((group) => group.modes);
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
    onAddTask(newTitle.trim(), selectedMode?.id, composerMode.cycles, composerMode.workMinutes, composerMode.breakMinutes, googleDestination);
    setNewTitle('');
    setComposerMode({ modeId: selectedMode?.id ?? composerMode.modeId });
  };

  const openTaskModes = () => {
    setModalSelectedModeId(selectedMode?.id);
    setPendingTaskCycles(composerMode.cycles ?? DEFAULT_CYCLES);
    setPendingTaskWorkMinutes(composerMode.workMinutes ?? DEFAULT_WORK_MINUTES);
    setPendingTaskBreakMinutes(composerMode.breakMinutes ?? DEFAULT_BREAK_MINUTES);
    setIsModeModalOpen(true);
  };

  const applyTaskMode = () => {
    setComposerMode({
      modeId: modalSelectedModeId ?? null,
      cycles: pendingTaskCycles,
      workMinutes: pendingTaskWorkMinutes,
      breakMinutes: pendingTaskBreakMinutes,
    });
    setIsModeModalOpen(false);
  };

  const handleConfirmAdd = useCallback((action: 'start' | 'queue') => {
    const title = newTitle.trim();
    if (!title) return;
    const chosenMode = modes.find((m) => m.id === modalSelectedModeId);
    const newTask = onAddTask(
      title,
      chosenMode?.id,
      pendingTaskCycles,
      pendingTaskWorkMinutes,
      pendingTaskBreakMinutes,
      googleDestination,
    );
    setNewTitle('');
    setComposerMode({ modeId: chosenMode?.id ?? null });
    setIsModeModalOpen(false);

    if (action === 'start') {
      onStartControlWithTask(newTask, chosenMode);
    }
  }, [googleDestination, modalSelectedModeId, modes, newTitle, onAddTask, onStartControlWithTask, pendingTaskBreakMinutes, pendingTaskCycles, pendingTaskWorkMinutes]);

  // Keyboard navigation inside the Mode Selection Modal
  useEffect(() => {
    if (!isModeModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsModeModalOpen(false);
        return;
      }

      if (e.defaultPrevented || (e.target instanceof Element && e.target.closest('[role="radiogroup"]'))) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Enter') {
        if (!e.shiftKey && e.target instanceof HTMLButtonElement) return;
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
      } else if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
        e.preventDefault();
        // No Mode is the first option. Number shortcuts still refer to saved modes.
        const currentIndex = modes.findIndex((m) => m.id === modalSelectedModeId) + 1;
        const optionCount = modes.length + 1;
        const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
        const nextIndex = (currentIndex + step + optionCount) % optionCount;
        setModalSelectedModeId(modes[nextIndex - 1]?.id);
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

  const taskDetails = (task: TaskItem) => {
    const parent = task.parentTaskId ? tasks.find(item => item.id === task.parentTaskId) : undefined;
    const list = task.googleTask?.accountId === googleTasks?.accountId
      ? googleTasks?.lists.find(item => item.id === task.googleTask?.listId)?.title : undefined;
    const schedule = task.scheduledDate
      ? `${task.scheduledDate} · ${task.scheduledTime || 'Date only'}` : undefined;
    const details = [task.googleTask && (list || 'Google Tasks'), schedule, parent && `Subtask of ${parent.title}`].filter(Boolean).join(' · ');
    return details && <span className="block text-[11px] opacity-70">{details}</span>;
  };

  const todayKey = localDayKey(new Date());
  const goalMinutes = dailyGoalMinutes && dailyGoalMinutes > 0 ? dailyGoalMinutes : 120;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayMins = React.useMemo(
    () => minutesOnDay((sessions || []).filter(countsTowardStats), todayKey),
    // Local midnight can move after a time zone change even when todayKey stays the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, todayKey, timeZone],
  );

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

  const priorities = queuePriorities;
  const groupOf = taskQueuePriority;
  const [queueClock, setQueueClock] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setQueueClock(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const timeKey = `${String(queueClock.getHours()).padStart(2, '0')}:${String(queueClock.getMinutes()).padStart(2, '0')}`;
  const { ordered: upNextTasks, main: mainTask } = priorityQueue(tasks, localDayKey(queueClock), timeKey);
  const queueOrder = JSON.stringify(upNextTasks.map(task => [groupOf(task), task.id]));

  useLayoutEffect(() => {
    const previous = previousPositions.current;
    const next = new Map<string, number>();
    for (const [, id] of JSON.parse(queueOrder) as [string, string][]) {
      const row = document.getElementById(`control-task-${id}`);
      if (!row) continue;
      if (draggedTaskId) row.getAnimations().forEach(animation => animation.cancel());
      const top = row.getBoundingClientRect().top;
      next.set(id, top);
      const old = previous.get(id);
      if (!draggedTaskId && old !== undefined && old !== top && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        row.getAnimations().forEach(animation => animation.cancel());
        row.animate([{ transform: `translateY(${old - top}px)` }, { transform: 'translateY(0)' }], { duration: 180, easing: 'ease-out' });
      }
    }
    previousPositions.current = next;
  }, [queueOrder, draggedTaskId]);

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

  const reorderTask = (sourceId: string, priority: 'high' | 'medium' | 'low', targetId?: string, after = false) => {
    if (sourceId !== targetId) onReorderTasks(sourceId, priority, targetId, after);
  };

  const startTaskDrag = (event: React.PointerEvent<HTMLDivElement>, task: TaskItem) => {
    if (event.button !== 0 || editingTaskId === task.id) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, summary, input, textarea, a') && !target.closest('[data-task-drag-handle]')) return;

    const row = event.currentTarget;
    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    let preview: HTMLElement | null = null;
    let destination: { priority: 'high' | 'medium' | 'low'; id?: string; after?: boolean } | null = null;
    let pointerX = startX;
    let pointerY = startY;
    let scrollFrame = 0;
    let scrollContainer: HTMLElement | null = row.parentElement;
    while (scrollContainer && !/(auto|scroll)/.test(getComputedStyle(scrollContainer).overflowY)) {
      scrollContainer = scrollContainer.parentElement;
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('blur', cancel);
      row.removeEventListener('lostpointercapture', cancel);
      cancelAnimationFrame(scrollFrame);
      if (row.hasPointerCapture(pointerId)) row.releasePointerCapture(pointerId);
      preview?.remove();
      cancelTaskDrag.current = null;
      setDraggedTaskId(null);
      setDropTarget(null);
      setDropGroup(null);
    };
    const cancel = () => cleanup();
    const keydown = (e: KeyboardEvent) => { if (e.key === 'Escape') cleanup(); };
    const updateDestination = () => {
      const hit = document.elementFromPoint(pointerX, pointerY);
      const group = hit?.closest<HTMLElement>('[data-task-priority]');
      const priority = group?.dataset.taskPriority as 'high' | 'medium' | 'low' | undefined;
      const hoveredRow = hit?.closest<HTMLElement>('[data-queue-task-id]');
      const id = hoveredRow?.dataset.queueTaskId;
      if (!priority || id === task.id) destination = null;
      else if (hoveredRow && id) {
        const rect = hoveredRow.getBoundingClientRect();
        destination = { priority, id, after: pointerY >= rect.top + rect.height / 2 };
      } else destination = { priority };
      setDropGroup(destination && !destination.id ? destination.priority : null);
      const next = destination?.id ? { id: destination.id, after: !!destination.after } : null;
      setDropTarget(previous => previous?.id === next?.id && previous?.after === next?.after ? previous : next);
    };
    const scroll = () => {
      if (scrollContainer && preview) {
        const bounds = scrollContainer.getBoundingClientRect();
        const edge = 48;
        const speed = pointerX >= bounds.left && pointerX <= bounds.right
          ? pointerY < bounds.top + edge ? -Math.min(18, (bounds.top + edge - pointerY) / 3)
            : pointerY > bounds.bottom - edge ? Math.min(18, (pointerY - bounds.bottom + edge) / 3) : 0
          : 0;
        if (speed) {
          const before = scrollContainer.scrollTop;
          scrollContainer.scrollTop += speed;
          if (scrollContainer.scrollTop !== before) updateDestination();
        }
      }
      scrollFrame = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      if (!preview) {
        if (Math.hypot(pointerX - startX, pointerY - startY) < 5) return;
        row.getAnimations().forEach(animation => animation.cancel());
        const rect = row.getBoundingClientRect();
        preview = row.cloneNode(true) as HTMLElement;
        preview.removeAttribute('id');
        preview.setAttribute('aria-hidden', 'true');
        Object.assign(preview.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, margin: '0', pointerEvents: 'none', zIndex: '9999', transition: 'none', opacity: '0.9' });
        document.body.appendChild(preview);
        row.setPointerCapture(pointerId);
        setDraggedTaskId(task.id);
        scrollFrame = requestAnimationFrame(scroll);
      }
      e.preventDefault();
      preview.style.transform = `translate(${pointerX - startX}px, ${pointerY - startY}px)`;
      updateDestination();
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      if (preview) updateDestination();
      if (preview && destination) reorderTask(task.id, destination.priority, destination.id, destination.after);
      cleanup();
    };
    cancelTaskDrag.current?.();
    cancelTaskDrag.current = cleanup;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', keydown);
    window.addEventListener('blur', cancel);
    row.addEventListener('lostpointercapture', cancel);
  };

  const dragHandle = (task: TaskItem) => (
    <button type="button" data-task-drag-handle className="grid w-5 min-h-8 place-items-center ui-radius-control shrink-0 cursor-grab active:cursor-grabbing opacity-70 group-hover:opacity-100 focus:opacity-100 transition-opacity"
      style={{ color: currentTheme.textMuted }} title="Drag to move; use up and down to reorder, left and right to change priority"
      aria-describedby="task-queue-keyboard-help"
      aria-label={`Reorder ${stripDateSuffix(task.title)}`}
      onKeyDown={event => {
        const group = uncompleted.filter(item => groupOf(item) === groupOf(task));
        const index = group.findIndex(item => item.id === task.id);
        const target = event.key === 'ArrowUp' ? group[index - 1] : event.key === 'ArrowDown' ? group[index + 1] : undefined;
        if (target) {
          event.preventDefault();
          reorderTask(task.id, groupOf(task), target.id, event.key === 'ArrowDown');
          setQueueAnnouncement(`${stripDateSuffix(task.title)} moved ${event.key === 'ArrowDown' ? 'down' : 'up'} in ${groupOf(task)} priority`);
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          const priority = priorities[priorities.indexOf(groupOf(task)) + (event.key === 'ArrowLeft' ? -1 : 1)];
          if (!priority) return;
          event.preventDefault();
          reorderTask(task.id, priority);
          setQueueAnnouncement(`${stripDateSuffix(task.title)} moved to ${priority} priority`);
          requestAnimationFrame(() => {
            const row = document.getElementById(`control-task-${task.id}`);
            const section = row?.closest('details');
            if (section) section.open = true;
            row?.querySelector<HTMLButtonElement>('[data-task-drag-handle]')?.focus();
          });
        }
      }}><GripVertical className="w-4 h-4" /></button>
  );

  const dropStyle = (id: string) => dropTarget?.id === id
    ? { boxShadow: `inset 0 ${dropTarget.after ? '-3px' : '3px'} 0 ${currentTheme.accent}` }
    : undefined;

  return (
    <div className="control-scroll-under-toolbar flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden select-none">
      <div className="control-scroll-inset control-page-flow flex-1 flex flex-col lg:overflow-y-auto max-w-5xl mx-auto w-full min-w-0">
        <header className="control-page-header">
          <div className="task-hero-copy">
            <h1 className="control-page-title">Tasks</h1>
            <p className="task-hero-summary control-metrics">
              {todayMins} of {goalMinutes} min focused today
            </p>
          </div>
          <div className="task-hero-actions">
            {onOpenPlanner && <button onClick={() => onOpenPlanner()} className="control-quiet-button"><Calendar size={15} aria-hidden="true" /> Plan my day</button>}
            {obsidianConfig?.enabled && <button onClick={handleManualSyncObsidian} disabled={isSyncingObsidian} aria-busy={isSyncingObsidian} className="control-quiet-button"><FolderSync size={15} className={isSyncingObsidian ? 'animate-spin' : ''} aria-hidden="true" />{isSyncingObsidian ? 'Syncing…' : 'Sync Obsidian'}</button>}
            {obsidianFeedback && <span className="task-sync-status" role="status">{obsidianFeedback}</span>}
          </div>
        </header>

        <div className="task-queue">
            <form onSubmit={handleCreate} className="task-composer">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Add a task…"
                aria-label="New task"
                className="task-composer-input"
              />
              <button
                type="button"
                className="task-mode-picker"
                style={{ '--task-mode-color': selectedMode?.color || currentTheme.textSecondary } as React.CSSProperties}
                onClick={openTaskModes}
                onContextMenu={(event) => {
                  event.preventDefault();
                  if (selectedMode) {
                    previousComposerModeId.current = selectedMode.id;
                    setComposerMode((current) => ({ ...current, modeId: null }));
                  } else {
                    const previousMode = modes.find((mode) => mode.id === previousComposerModeId.current) ?? modes[0];
                    if (previousMode) setComposerMode((current) => ({ ...current, modeId: previousMode.id }));
                  }
                }}
                aria-label={`Choose task mode (current: ${selectedModeName})`}
                aria-haspopup="dialog"
                aria-expanded={isModeModalOpen}
                title={`${selectedModeName} · Right-click to ${selectedMode ? 'clear' : 'restore'} mode`}
              >
                <DynamicIcon name={selectedMode?.icon || 'Shield'} className="w-4 h-4 shrink-0" />
                <span className="truncate">{selectedModeName}</span>
                <ChevronDown size={13} className="shrink-0" aria-hidden="true" />
              </button>
              <button type="submit" disabled={!newTitle.trim()} className="task-primary-button">
                <Plus size={15} aria-hidden="true" />
                Add Task
              </button>
            </form>

            {/* SECTION 1b: DUE FOR REVIEW (spaced repetition) */}
            {dueForReview.length > 0 && (
              <details className="space-y-3">
                <summary className="control-task-disclosure">Reviews due ({dueForReview.length})</summary>
                <div className="space-y-2">
                  {dueForReview.map((task) => {
                    const overdue = (task.review?.dueDay || '') < todayKey;
                    return (
                      <div
                        key={task.id}
                        className="p-3.5 ui-radius-panel liquid-glass-card border space-y-2.5"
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
                            className="px-2.5 py-1 ui-radius-control text-xs font-semibold transition-colors cursor-pointer flex items-center space-x-1 shrink-0 disabled:opacity-50 disabled:cursor-wait"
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
                              className="flex-1 px-2 py-1.5 ui-radius-control liquid-glass border text-[11px] font-bold transition-all hover:scale-[1.02] active:scale-95 cursor-pointer"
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

            <section aria-labelledby="task-queue-heading" className="task-queue-section">
                <h2 id="task-queue-heading" className="task-section-heading control-section-title">
                  Tasks <span aria-label={`${upNextTasks.length} queued`}>{upNextTasks.length}</span>
                </h2>

                <span id="task-queue-keyboard-help" className="sr-only">Use up and down arrows to reorder within a group, or left and right arrows to change priority.</span>
                <span className="sr-only" role="status" aria-live="polite">{queueAnnouncement}</span>
                {priorities.map(priority => {
                  const group = upNextTasks.filter(task => groupOf(task) === priority);
                  if (!group.length && !draggedTaskId) return null;
                  return <details key={priority} open data-task-priority={priority} className={`task-priority-group task-priority-${priority} ${dropGroup === priority ? 'task-priority-drop' : ''}`}>
                    <summary className="control-task-disclosure"><Flag className="task-priority-flag" size={15} fill="currentColor" aria-hidden="true" />{priority.charAt(0).toUpperCase() + priority.slice(1)} <span>{group.length}</span></summary>
                    <div className="task-queue-list task-priority-list">
                  {group.map((task) => (
                    <div
                      key={task.id}
                      id={`control-task-${task.id}`}
                      tabIndex={-1}
                      data-queue-task-id={task.id}
                      onPointerDown={event => startTaskDrag(event, task)}
                      className={`task-queue-row liquid-glass-card group cursor-grab active:cursor-grabbing ${mainTask?.id === task.id ? 'task-main-priority' : ''}`}
                      style={{ ...dropStyle(task.id), opacity: draggedTaskId === task.id ? 0.5 : 1 }}
                    >
                      <div className="flex items-center space-x-3 flex-1 min-w-0">
                        {dragHandle(task)}
                        <button
                          onClick={() => handleToggle(task)}
                          className="task-check"
                          aria-label={`Complete ${stripDateSuffix(task.title)}`}
                          title="Mark done"
                        >
                          <Check size={12} aria-hidden="true" />
                        </button>

                        <div className="flex items-center space-x-2 flex-1 min-w-0">
                          <div className="min-w-0">
                            <span
                              onDoubleClick={() => setEditingTask(task)}
                              className="task-row-title min-w-0 wrap-anywhere cursor-pointer hover:opacity-80"
                              style={{ color: currentTheme.textPrimary }}
                              title="Double click to edit"
                            >
                              {stripDateSuffix(task.title) || 'Untitled task'}
                            </span>
                            {taskDetails(task)}
                          </div>

                            {dueForReview.some((review) => review.id === task.id) && <span className="text-xs text-violet-500 shrink-0">Review due</span>}

                        </div>
                      </div>

                      {/* Task actions */}
                      <div className="task-row-actions">

                        {mainTask?.id === task.id && <button type="button" className="task-primary-button" disabled={isStartingSession} onClick={() => onStartControlWithTask(task)}><Play size={14} fill="currentColor" /> Start focus</button>}
                        {onOpenPlanner && task.source !== 'calendar' && <button type="button" onClick={() => onOpenPlanner(task.id)} className="control-quiet-button" aria-label={`Schedule ${stripDateSuffix(task.title)} in Planner`} title="Schedule in Planner"><Calendar size={14} /><span>Schedule</span></button>}

                        <details className="task-row-options relative">
                          <summary aria-label={`More options for ${stripDateSuffix(task.title)}`} title="More task options">···</summary>
                          <div className="task-row-menu">
                            {task.spazioProjectId && (
                              <button type="button" className="control-quiet-button" onClick={() => removeSpazioLink(task)}>Remove Spazio link</button>
                            )}
                            <div className="flex items-center gap-2">
                              {task.review ? (
                                <span className="control-quiet-button" title={`Repeats every ${task.review.intervalDays}d`}>
                                  <RotateCcw size={14} aria-hidden="true" /><span>Review</span>
                                </span>
                              ) : (
                                <button type="button" className="control-quiet-button" onClick={() => onUpdateTask(startReviewing(task, todayKey), task)} title="Repeat as a review task (spaced repetition)">
                                  <RotateCcw size={14} aria-hidden="true" /><span>Review</span>
                                </button>
                              )}
                              <button type="button" className="control-icon-button" onClick={() => setEditingTask(task)} aria-label="Edit task" title="Edit task">
                                <Pencil size={14} aria-hidden="true" />
                              </button>
                            </div>
                            {typeof task.cycles === 'number' && task.cycles > 1 && (
                              <span
                                className="inline-flex items-center px-2 py-0.5 ui-radius-control text-[10px] font-mono shrink-0 text-sky-400"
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
                          </div>
                        </details>
                        <button
                          type="button"
                          onClick={() => onDeleteTask(task.id)}
                          className="control-icon-button hover:text-rose-500 hover:bg-rose-500/10"
                          style={{ color: currentTheme.textMuted }}
                          aria-label={`Delete ${stripDateSuffix(task.title)}`}
                          title="Delete"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {group.length === 0 && <div className="task-priority-empty">Drop a task here</div>}
                    </div>
                  </details>;
                })}
            </section>

            {/* Completed tasks */}
            {completed.length > 0 && (
              <details className="space-y-3 pt-2">
                <summary className="control-task-disclosure">
                  Completed ({completed.length})
                </summary>
                <button onClick={onClearCompletedTasks} className="control-quiet-button"><Trash2 size={15} aria-hidden="true" /> Clear completed</button>

                <div className="task-queue-list">
                  {completed.map((task) => (
                    <div
                      key={task.id}
                      id={`control-task-${task.id}`}
                      tabIndex={-1}
                      className="task-queue-row justify-between"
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
                          className="task-row-title line-through truncate flex-1"
                          style={{ color: currentTheme.textMuted }}
                        >
                          {stripDateSuffix(task.title)}
                        </span>
                      </div>

                      {taskDetails(task)}
                      <button type="button" className="control-quiet-button" onClick={() => setEditingTask(task)}>Edit task</button>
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
      </div>

      {/* =========================================================================
          OPTIONAL TASK SETTINGS
          ========================================================================= */}
      {editingTask && <TaskEditor key={editingTask.id} task={editingTask} tasks={tasks} modes={modes} googleTasks={googleTasks}
        theme={theme} onSave={onUpdateTask} onClose={() => setEditingTask(null)} />}

      {isModeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none">
          {/* Backdrop */}
          <div 
            onClick={() => setIsModeModalOpen(false)} 
            className="absolute inset-0 bg-transparent transition-opacity animate-in fade-in duration-200" 
          />

          {/* Modal Container */}
          <div
            ref={taskSettingsRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Task settings"
            className="relative w-full max-w-xl p-6 sm:p-7 ui-radius-panel border shadow-2xl z-10 space-y-5 animate-modal-in"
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
                className="p-1.5 ui-radius-control hover:opacity-70 transition-opacity cursor-pointer"
                style={{ color: currentTheme.textSecondary }}
                title="Cancel (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {newTitle.trim() && (
              <div
                className="px-4 py-3 ui-radius-control liquid-glass border flex items-center space-x-2.5"
                style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
              >
                <Sparkles className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="text-sm font-semibold truncate flex-1" style={{ color: currentTheme.textPrimary }}>
                  {newTitle.trim()}
                </span>
              </div>
            )}

            {/* Modes Cards Grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono" style={{ color: currentTheme.textSecondary }}>
                <span>AVAILABLE MODES</span>
                <span className="flex items-center gap-2">
                  {modes.length > 0 && <span className="hidden sm:inline">Press keys [1 - {Math.min(9, modes.length)}] or arrows</span>}
                  <ModeViewToggle view={modePickerView} onChange={setModePickerView} theme={theme} reducedMotion={reducedMotion} />
                </span>
              </div>

              <div className={modePickerView === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[300px] overflow-y-auto pr-1' : 'space-y-1.5 max-h-[300px] overflow-y-auto pr-1'}>
                <button
                  type="button"
                  aria-pressed={modalSelectedModeId === undefined}
                  onClick={() => setModalSelectedModeId(undefined)}
                  className="task-mode-option flex w-full items-center justify-between gap-2.5 text-xs font-bold sm:col-span-2"
                >
                  No Mode
                  {modalSelectedModeId === undefined && <Check size={14} aria-hidden="true" />}
                </button>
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
                      aria-pressed={isSelected}
                      onClick={() => setModalSelectedModeId(m.id)}
                      className={`p-3.5 ui-radius-control text-left transition-all cursor-pointer border relative group ${
                        isSelected
                          ? isDark
                            ? 'bg-sky-500/15 border-sky-400 shadow-[0_0_15px_rgba(56,189,248,0.25)]'
                            : 'bg-sky-50 border-sky-500 shadow-md'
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
                            className="p-1 ui-radius-control"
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
                              className="text-[10px] font-mono px-1.5 py-0.2 ui-radius-control liquid-glass opacity-70"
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
                        aria-pressed={isSelected}
                        onClick={() => setModalSelectedModeId(m.id)}
                        className={`w-full p-2.5 ui-radius-control flex items-center gap-2.5 text-left transition-all cursor-pointer border ${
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
                          className="p-1 ui-radius-control shrink-0"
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
                            className="text-[10px] font-mono px-1.5 py-0.2 ui-radius-control liquid-glass opacity-70 shrink-0"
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
                  className="px-3 py-2.5 ui-radius-control liquid-glass border"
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
                      className="w-7 h-7 ui-radius-control liquid-glass border text-sm font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-30"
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
                      className="w-7 h-7 ui-radius-control liquid-glass border text-sm font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-30"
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
              <button type="button" className="control-quiet-button" onClick={applyTaskMode}>
                <Check size={15} aria-hidden="true" />
                Apply settings
              </button>

              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleConfirmAdd('queue')}
                  disabled={!newTitle.trim()}
                  className="flex-1 sm:flex-initial px-4 py-2.5 ui-radius-control liquid-glass border text-xs font-semibold hover:opacity-85 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-default flex items-center justify-center space-x-1.5"
                  style={{ color: currentTheme.textPrimary }}
                  title="Add to queue (Shift+Enter)"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add to Queue</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleConfirmAdd('start')}
                  disabled={!newTitle.trim()}
                  className="flex-1 sm:flex-initial px-5 py-2.5 ui-radius-control text-xs font-bold transition-all active:scale-95 shadow-lg cursor-pointer disabled:opacity-50 disabled:cursor-default flex items-center justify-center space-x-1.5"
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

    </div>
  );
};
