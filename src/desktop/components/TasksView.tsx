import { language, tr } from '../language';
import { extraCyclesByTask } from '../services/sessionRecord';
import { priorityQueue, queuePriorities, taskQueuePriority } from '../services/taskPriorityQueue';
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { Calendar, CheckCircle2, Flag, FolderSync, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { TaskItem, ObsidianConfig, ControlSession, DayPlan } from '../types';
import { THEMES } from '../styles/themes';
import { obsidianService } from '../services/obsidian';
import { stripDateSuffix } from '../services/taskTitles';
import { countsTowardStats, localDayKey, minutesOnDay } from '../services/progress';
import { TaskDetails, TaskQueueRow, type QueueActions } from './TaskQueueRow';
import { Glide, type Landing } from './Glide';
import { DayColumn, type DayColumnHandle } from './DayColumn';
import { carry } from '../features/planner/carry';
import type { PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { dueReviews, gradeReview } from '../services/reviews';
import { UnsentGoogleTasks } from './UnsentGoogleTasks';
import type { CardAnchor } from './Card';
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
  onPlanDay?: () => void;
  /** Shows today beside the list. */
  plans?: Record<string, DayPlan>;
  onSavePlan?: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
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
  onPlanDay,
  plans,
  onSavePlan,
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
        setObsidianFeedback(language === 'ru' ? `Задач синхронизировано: ${res.syncedCount}` : `Synced ${res.syncedCount} tasks`);
        setTimeout(() => setObsidianFeedback(null), 3000);
      } else {
        setObsidianFeedback(tr("Sync failed"));
        setTimeout(() => setObsidianFeedback(null), 3000);
      }
    } catch {
      setObsidianFeedback(tr("Sync failed"));
      setTimeout(() => setObsidianFeedback(null), 3000);
    } finally {
      setIsSyncingObsidian(false);
    }
  };

  const [editing, setEditing] = useState<{ task: TaskItem; anchor: CardAnchor } | null>(null);
  const editingTaskId = editing?.task.id;
  const setEditingTask = (task: TaskItem, x?: number) => setEditing({ task, anchor: { selector: `#control-task-${CSS.escape(task.id)}`, x } });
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
  const cancelTaskDrag = useRef<(() => void) | null>(null);
  const landing = useRef<Landing>(new Map());
  const day = useRef<DayColumnHandle>(null);
  useEffect(() => () => cancelTaskDrag.current?.(), []);

  const reducedMotion = useReducedMotion();
  const handleToggle = (task: TaskItem, button: HTMLButtonElement) => {
    const isNowCompleted = !task.completed;
    if (isNowCompleted && !reducedMotion) {
      const rect = button.getBoundingClientRect();
      confetti({
        particleCount: 24,
        spread: 50,
        origin: {
          x: (rect.left + rect.width / 2) / window.innerWidth,
          y: (rect.top + rect.height / 2) / window.innerHeight,
        },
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
    if (!confirm(language === 'ru' ? `Отвязать «${task.title}» от проекта Spazio?` : `Remove “${task.title}” from its Spazio project?`)) return;
    const updated = { ...task };
    delete updated.spazioProjectId;
    onUpdateTask(updated, task);
  };

  const tasksById = React.useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const parentOf = (task: TaskItem) => task.parentTaskId ? tasksById.get(task.parentTaskId) : undefined;
  const listOf = (task: TaskItem) => task.googleTask && task.googleTask.accountId === googleTasks?.accountId
    ? googleTasks?.lists.find(item => item.id === task.googleTask?.listId)?.title : undefined;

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

  // Split tasks
  const completed = React.useMemo(() => tasks.filter(task => task.completed), [tasks]);

  const priorities = queuePriorities;
  const groupOf = taskQueuePriority;
  const [queueClock, setQueueClock] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setQueueClock(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const timeKey = `${String(queueClock.getHours()).padStart(2, '0')}:${String(queueClock.getMinutes()).padStart(2, '0')}`;
  const dayKey = localDayKey(queueClock);
  const { ordered: upNextTasks, main: mainTask } = React.useMemo(
    () => priorityQueue(tasks, dayKey, timeKey), [tasks, dayKey, timeKey],
  );

  // Spaced-repetition reviews due today or earlier.
  const dueForReview = React.useMemo(() => dueReviews(tasks, todayKey), [tasks, todayKey]);
  const dueIds = React.useMemo(() => new Set(dueForReview.map(task => task.id)), [dueForReview]);
  const GRADES: { label: string; quality: 1 | 3 | 4 | 5 }[] = [
    { label: tr("Again"), quality: 1 },
    { label: tr("Hard"), quality: 3 },
    { label: tr("Good"), quality: 4 },
    { label: tr("Easy"), quality: 5 },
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

    let destination: { priority: 'high' | 'medium' | 'low'; id?: string; after?: boolean } | null = null;
    let onDay = false;
    const aim = (x: number, y: number) => {
      onDay = !!day.current?.aim(task, x, y);
      const hit = onDay ? null : document.elementFromPoint(x, y);
      const priority = hit?.closest<HTMLElement>('[data-task-priority]')?.dataset.taskPriority as 'high' | 'medium' | 'low' | undefined;
      const hoveredRow = hit?.closest<HTMLElement>('[data-queue-task-id]');
      const id = hoveredRow?.dataset.queueTaskId;
      if (!priority || id === task.id) destination = null;
      else if (hoveredRow && id) {
        const rect = hoveredRow.getBoundingClientRect();
        destination = { priority, id, after: y >= rect.top + rect.height / 2 };
      } else destination = { priority };
      setDropGroup(destination && !destination.id ? destination.priority : null);
      const next = destination?.id ? { id: destination.id, after: !!destination.after } : null;
      setDropTarget(previous => previous?.id === next?.id && previous?.after === next?.after ? previous : next);
      return onDay;
    };
    cancelTaskDrag.current?.();
    cancelTaskDrag.current = carry(event, {
      card: event.currentTarget,
      onStart: () => setDraggedTaskId(task.id),
      onMove: aim,
      onEnd: (point, box) => {
        if (point) aim(point.x, point.y);
        if (point && onDay) day.current?.drop(task);
        else {
          // The row settles from the hand, wherever it ends up.
          landing.current.set(task.id, box);
          if (point && destination) reorderTask(task.id, destination.priority, destination.id, destination.after);
        }
        day.current?.clear();
        cancelTaskDrag.current = null;
        setDraggedTaskId(null);
        setDropTarget(null);
        setDropGroup(null);
      },
    });
  };

  const moveFromKeyboard = (event: React.KeyboardEvent<HTMLButtonElement>, task: TaskItem) => {
    if (!event.key.startsWith('Arrow')) return;
    const group = upNextTasks.filter(item => groupOf(item) === groupOf(task));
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
  };

  // Keep event handlers current without invalidating unchanged rows when App
  // supplies fresh callbacks. Only read this ref in event handlers.
  const actions: QueueActions = {
    startTaskDrag, moveFromKeyboard, handleToggle, setEditingTask, removeSpazioLink,
    onStartControlWithTask, onOpenPlanner, onUpdateTask, onDeleteTask,
  };
  const rowActions = useRef(actions);
  useLayoutEffect(() => { rowActions.current = actions; });

  return (
    <div className="control-scroll-under-toolbar flex-1 flex min-h-0 overflow-hidden select-none">
      <div data-drag-scroll className="control-scroll-inset task-list-pane flex-1 overflow-y-auto min-w-0">
      <div className="control-page-flow flex flex-col max-w-5xl mx-auto w-full">
        <header className="control-page-header">
          <div className="task-hero-copy">
            <h1 className="control-page-title">{tr("Tasks")}</h1>
            <p className="task-hero-summary control-metrics">
              {todayMins} {language === 'ru' ? 'из' : 'of'} {goalMinutes} {tr("min focused today")}
            </p>
          </div>
          <div className="task-hero-actions">
            {onPlanDay && <button onClick={onPlanDay} className="control-quiet-button"><Calendar size={15} aria-hidden="true" /> {tr("Plan my day")}</button>}
            {obsidianConfig?.enabled && <button onClick={handleManualSyncObsidian} disabled={isSyncingObsidian} aria-busy={isSyncingObsidian} className="control-quiet-button"><FolderSync size={15} className={isSyncingObsidian ? 'animate-spin' : ''} aria-hidden="true" />{isSyncingObsidian ? tr("Syncing…") : tr("Sync Obsidian")}</button>}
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

            <UnsentGoogleTasks status={googleTasks} />

            {/* SECTION 1b: DUE FOR REVIEW (spaced repetition) */}
            {dueForReview.length > 0 && (
              <TaskDisclosure label={`${language === 'ru' ? 'К повторению' : 'Reviews due'} (${dueForReview.length})`}>{() => (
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
                            {overdue ? (language === 'ru' ? 'просрочено' : 'overdue') : tr("due today")} · ×{task.review?.reps || 0}
                          </span>
                          <button
                            onClick={() => onStartControlWithTask(task)}
                            disabled={isStartingSession}
                            className="px-2.5 py-1 ui-radius-control text-xs font-semibold cursor-pointer flex items-center space-x-1 shrink-0 disabled:opacity-50 disabled:cursor-wait"
                            style={{
                              backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
                              color: currentTheme.textPrimary,
                            }}
                            title={tr("Start a control session on this review")}
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            <span>{tr("Review")}</span>
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {GRADES.map((g) => (
                            <button
                              key={g.label}
                              onClick={() => gradeTask(task, g.quality)}
                              className="flex-1 px-2 py-1.5 ui-radius-control liquid-glass border text-[11px] font-bold cursor-pointer"
                              style={{ color: currentTheme.textSecondary }}
                              title={`${language === 'ru' ? 'Оценка' : 'Grade'}: ${g.label}`}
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

            <Glide as="section" aria-labelledby="task-queue-heading" className="task-queue-section" order={[upNextTasks, !!draggedTaskId]} landing={landing} fadeOut>
                <h2 id="task-queue-heading" className="task-section-heading control-section-title">
                  {tr("Tasks")} <span aria-label={`${upNextTasks.length} queued`}>{upNextTasks.length}</span>
                </h2>

                <span id="task-queue-keyboard-help" className="sr-only">{tr("Use up and down arrows to reorder within a group, or left and right arrows to change priority.")}</span>
                <span className="sr-only" role="status" aria-live="polite">{queueAnnouncement}</span>
                {priorities.map(priority => {
                  const group = upNextTasks.filter(task => groupOf(task) === priority);
                  if (!group.length && !draggedTaskId) return null;
                  return <details key={priority} open data-task-priority={priority} className={`task-priority-group task-priority-${priority} ${dropGroup === priority ? 'task-priority-drop' : ''}`}>
                    <summary data-glide={`group-${priority}`} className="control-task-disclosure"><Flag className="task-priority-flag" size={15} fill="currentColor" aria-hidden="true" />{language === 'ru' ? { high: 'Высокий', medium: 'Средний', low: 'Низкий' }[priority] : priority.charAt(0).toUpperCase() + priority.slice(1)} <span>{group.length}</span></summary>
                    <div className="task-queue-list task-priority-list">
                      {group.map(task => (
                        <TaskQueueRow
                          key={task.id}
                          task={task}
                          actions={rowActions}
                          theme={theme}
                          modes={modes}
                          parent={parentOf(task)}
                          list={listOf(task)}
                          todayKey={todayKey}
                          main={mainTask?.id === task.id}
                          due={dueIds.has(task.id)}
                          extraCycles={extraCycles.get(task.id)}
                          canSchedule={!!onOpenPlanner && task.source !== 'calendar'}
                          starting={isStartingSession && mainTask?.id === task.id}
                          dragging={draggedTaskId === task.id}
                          dropAfter={dropTarget?.id === task.id ? dropTarget.after : undefined}
                        />
                      ))}
                      {group.length === 0 && <div className="task-priority-empty">{tr("Drop a task here")}</div>}
                    </div>
                  </details>;
                })}

            {/* Completed tasks */}
            {completed.length > 0 && (
              <TaskDisclosure
                glide="completed"
                label={`${tr("Completed")} (${completed.length})`}
                className="pt-2"
                revealTarget={!!taskNavigation && tasksById.get(taskNavigation.taskId)?.completed}
              >{() => <>
                <button onClick={onClearCompletedTasks} className="control-quiet-button"><Trash2 size={15} aria-hidden="true" /> {tr("Clear completed")}</button>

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
                          onClick={event => handleToggle(task, event.currentTarget)}
                          className="text-emerald-500 cursor-pointer shrink-0 control-bare-button"
                          title={tr("Reopen task")}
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

                      <TaskDetails task={task} modes={modes} parent={parentOf(task)} list={listOf(task)} />
                      <button type="button" className="control-quiet-button" onClick={() => setEditingTask(task)}>{tr("Edit task")}</button>
                      {task.spazioProjectId && (
                        <button type="button" className="control-quiet-button" onClick={() => removeSpazioLink(task)}>{tr("Remove Spazio link")}</button>
                      )}
                      <button
                        onClick={() => onDeleteTask(task.id)}
                        className="p-1.5 hover:text-rose-500 cursor-pointer ui-radius-control"
                        style={{ color: currentTheme.textMuted }}
                        title={tr("Delete record")}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </>}</TaskDisclosure>
            )}
            </Glide>
        </div>
      </div>

      </div>
      {plans && onSavePlan && <DayColumn ref={day} tasks={tasks} modes={modes} plans={plans} onSavePlan={onSavePlan}
        modeFolders={modeFolders} onOpenTask={(task, anchor) => setEditing({ task, anchor })} />}

      {editing && <TaskEditor key={editing.task.id} task={editing.task} tasks={tasks} modes={modes} modeFolders={modeFolders} googleTasks={googleTasks}
        anchor={editing.anchor} onSave={onUpdateTask} onClose={() => setEditing(null)} />}
    </div>
  );
};

// A direct task link needs its row mounted before the navigation effect focuses it.
function TaskDisclosure({ label, className = '', revealTarget, glide, children }: {
  label: string;
  glide?: string;
  className?: string;
  revealTarget?: boolean;
  children: () => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details data-glide={glide} className={`space-y-3 ${className}`} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="control-task-disclosure">{label}</summary>
      {(open || revealTarget) && children()}
    </details>
  );
}
