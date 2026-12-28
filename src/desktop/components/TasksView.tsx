import { extraCyclesByTask } from '../services/sessionRecord';
import { formatDay } from '../services/formatDate';
import { priorityQueue, queuePriorities, taskQueuePriority } from '../services/taskPriorityQueue';
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { Calendar, Check, CheckCircle2, Flag, FolderSync, GripVertical, Pencil, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { TaskItem, ObsidianConfig, ControlSession } from '../types';
import { THEMES } from '../styles/themes';
import { obsidianService } from '../services/obsidian';
import { stripDateSuffix } from '../services/taskTitles';
import { countsTowardStats, localDayKey, minutesOnDay } from '../services/progress';
import { checkQuestionDensity } from '../services/sessionFlow';
import { dueReviews, gradeReview, startReviewing } from '../services/reviews';
import { formatTime12h } from '../services/calendarGrid';
import { formatTiming, taskTiming } from '../services/taskTiming';
import { TaskEditor } from './TaskEditor';
import { TaskComposer, type TaskComposerProps } from './TaskComposer';

interface TasksViewProps extends TaskComposerProps {
  tasks: TaskItem[];
  taskNavigation?: { taskId: string } | null;
  sessions?: ControlSession[];
  dailyGoalMinutes?: number;
  obsidianConfig?: ObsidianConfig;
  onUpdateTask: (task: TaskItem, expected: TaskItem) => boolean;
  onDeleteTask: (taskId: string) => void;
  onReorderTasks: (sourceId: string, priority: 'high' | 'medium' | 'low', targetId?: string, after?: boolean) => void;
  onClearCompletedTasks: () => void;
  /** True while auth/blocking is starting; prevents duplicate start flows. */
  isStartingSession?: boolean;
  onOpenPlanner?: (taskId?: string) => void;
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

  const tasksById = React.useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const taskDetails = (task: TaskItem) => {
    const parent = task.parentTaskId ? tasksById.get(task.parentTaskId) : undefined;
    const list = task.googleTask?.accountId === googleTasks?.accountId
      ? googleTasks?.lists.find(item => item.id === task.googleTask?.listId)?.title : undefined;
    const schedule = task.scheduledDate
      ? `${formatDay(task.scheduledDate)} · ${task.scheduledTime ? formatTime12h(task.scheduledTime) : 'Date only'}` : undefined;
    const details = [!task.completed && formatTiming(taskTiming(task, modes)), task.googleTask && (list || 'Google Tasks'), schedule, parent && `Subtask of ${parent.title}`].filter(Boolean).join(' · ');
    return details && <span className="block text-[11px] opacity-70">{details}</span>;
  };

  const extraCycles = React.useMemo(() => extraCyclesByTask(sessions || []), [sessions]);
  const todayKey = localDayKey(new Date());
  const goalMinutes = dailyGoalMinutes && dailyGoalMinutes > 0 ? dailyGoalMinutes : 120;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayMins = React.useMemo(
    () => minutesOnDay((sessions || []).filter(countsTowardStats), todayKey),
    // Local midnight can move after a time zone change even when todayKey stays the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, todayKey, timeZone],
  );

  // The task's own time next to what was actually controlled (+ question target).
  const renderTime = (task: TaskItem) => {
    const timing = taskTiming(task, modes);
    const planned = timing.work * timing.cycles;
    const actual = task.controlMinutes || 0;
    const density = task.targetCount != null ? checkQuestionDensity(task.targetCount, task.targetCountLabel, planned) : null;
    return (
      <span
        className="inline-flex items-center font-mono text-[10px] shrink-0"
        style={{ color: currentTheme.textMuted }}
        title={`Takes ${formatTiming(timing)}${actual > 0 ? ` · ${actual}m controlled so far` : ''}`}
      >
        {task.targetCount != null && <><span className={density ? 'text-amber-500 font-bold' : ''}>{task.doneCount || 0}/{task.targetCount} {task.targetCountLabel || 'items'}</span><span className="opacity-50">&nbsp;·&nbsp;</span></>}
        <span>{formatTiming(timing)}</span>
        {actual > 0 && <><span className="opacity-50">&nbsp;·&nbsp;</span><span style={{ color: actual > planned ? '#f59e0b' : '#10b981' }}>{actual}m done</span></>}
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
  const dueIds = new Set(dueForReview.map(task => task.id));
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
            <TaskComposer
              modes={modes}
              modeFolders={modeFolders}
              googleTasks={googleTasks}
              theme={theme}
              onAddTask={onAddTask}
              onStartControlWithTask={onStartControlWithTask}
            />

            {/* SECTION 1b: DUE FOR REVIEW (spaced repetition) */}
            {dueForReview.length > 0 && (
              <TaskDisclosure label={`Reviews due (${dueForReview.length})`}>{() => (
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
              )}</TaskDisclosure>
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

                            {dueIds.has(task.id) && <span className="text-xs text-violet-500 shrink-0">Review due</span>}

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
                            {(((task.cycles || 0) > 1 && (task.cyclesCompleted || 0) > 0) || extraCycles.has(task.id)) && (
                              <span
                                className="inline-flex items-center px-2 py-0.5 ui-radius-control text-[10px] font-mono shrink-0 text-sky-400"
                                style={{
                                  backgroundColor: isDark ? 'rgba(56,189,248,0.12)' : 'rgba(56,189,248,0.12)',
                                }}
                                title={`${task.cyclesCompleted || 0} of ${task.cycles || 1} planned cycles done${extraCycles.has(task.id) ? `, plus ${extraCycles.get(task.id)} extra` : ''}. ${(task.cyclesCompleted || 0) >= (task.cycles || 1) ? 'Starting again runs an extra cycle.' : `Starting resumes at cycle ${(task.cyclesCompleted || 0) + 1}.`}`}
                              >
                                {`${task.cyclesCompleted || 0}/${task.cycles || 1} ✓${extraCycles.has(task.id) ? ` +${extraCycles.get(task.id)} extra` : ''}`}
                              </span>
                            )}
                            {renderTime(task)}
                            <button
                              type="button"
                              onClick={() => onDeleteTask(task.id)}
                              className="control-quiet-button hover:text-rose-500 hover:bg-rose-500/10"
                              aria-label={`Delete ${stripDateSuffix(task.title)}`}
                            >
                              <Trash2 size={14} aria-hidden="true" /><span>Delete</span>
                            </button>
                          </div>
                        </details>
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
              <TaskDisclosure
                label={`Completed (${completed.length})`}
                className="pt-2"
                revealTarget={!!taskNavigation && tasksById.get(taskNavigation.taskId)?.completed}
              >{() => <>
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
              </>}</TaskDisclosure>
            )}
        </div>
      </div>

      {editingTask && <TaskEditor key={editingTask.id} task={editingTask} tasks={tasks} modes={modes} googleTasks={googleTasks}
        theme={theme} onSave={onUpdateTask} onClose={() => setEditingTask(null)} />}
    </div>
  );
};

// A direct task link needs its row mounted before the navigation effect focuses it.
function TaskDisclosure({ label, className = '', revealTarget, children }: {
  label: string;
  className?: string;
  revealTarget?: boolean;
  children: () => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className={`space-y-3 ${className}`} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="control-task-disclosure">{label}</summary>
      {(open || revealTarget) && children()}
    </details>
  );
}
