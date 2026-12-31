import { language, locale, tr } from '../language';
import { priorityQueue, queuePriorities, taskQueuePriority, type QueuePriority } from '../services/taskPriorityQueue';
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { Calendar, CalendarArrowUp, CalendarClock, CalendarX2, Check, ChevronDown, FolderSync, PanelRight, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { TaskItem, ObsidianConfig, ControlSession, DayPlan, GoogleTaskSyncStatus } from '../types';
import { obsidianService } from '../services/obsidian';
import { stripDateSuffix } from '../services/taskTitles';
import { countsTowardStats, localDayKey, minutesOnDay } from '../services/progress';
import { TaskQueueRow, type QueueActions } from './TaskQueueRow';
import { Glide, type Landing } from './Glide';
import { DayColumn, type DayColumnHandle } from './DayColumn';
import { carry } from '../features/planner/carry';
import { EVENING } from '../features/planner/planDay';
import type { PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { dueReviews, gradeReview } from '../services/reviews';
import { UnsentGoogleTasks } from './UnsentGoogleTasks';
import type { CardAnchor } from './Card';
import { Menu, type MenuGroup } from './Menu';
import { TaskCard, TaskPanel, type TaskActions } from './TaskPanel';
import { TaskComposer, type TaskComposerProps } from './TaskComposer';
import './Tasks.css';

interface TasksViewProps extends TaskComposerProps, TaskActions {
  tasks: TaskItem[];
  googleTasks?: GoogleTaskSyncStatus;
  taskNavigation?: { taskId: string } | null;
  sessions?: ControlSession[];
  obsidianConfig?: ObsidianConfig;
  onReorderTasks: (sourceId: string, priority: QueuePriority, targetId?: string, after?: boolean) => void;
  onClearCompletedTasks: (ids: string[]) => void;
  /** There was no free time for a task that was planned with one click. */
  onNoRoom: () => void;
  /** True while auth/blocking is starting; prevents duplicate start flows. */
  isStartingSession?: boolean;
  onOpenPlanner?: (taskId?: string) => void;
  /** Gives every open task a time on a day, or only one of them. Returns the new blocks. */
  onPlanDay?: (date: string, taskId?: string) => { taskId: string; blockId: string }[];
  /** Shows today beside the list. */
  plans?: Record<string, DayPlan>;
  onSavePlan?: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
  onObsidianSynced?: (at: string) => void;
}

/** How long a ticked task stays, so the line through it can be seen. */
const TICK_MS = 520;

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  googleTasks,
  taskNavigation,
  modes,
  modeFolders,
  sessions,
  onAddTask,
  onReorderTasks,
  onClearCompletedTasks,
  onNoRoom,
  isStartingSession = false,
  onOpenPlanner,
  onPlanDay,
  plans,
  onSavePlan,
  obsidianConfig,
  onObsidianSynced,
  ...taskActions
}) => {
  const { onEditTask, onFindTime, onTakeOffCalendar, onDeleteTask, onStartControlWithTask } = taskActions;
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

  /** The task whose details are at the side, or on a card in the day. */
  const [opened, setOpened] = useState<{ id: string; anchor?: CardAnchor } | null>(null);
  const openedTask = opened ? tasks.find(task => task.id === opened.id) : undefined;
  const [menu, setMenu] = useState<{ task: TaskItem; at: { x: number; y: number } } | null>(null);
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
  const dragEnded = useRef(-Infinity);
  const landing = useRef<Landing>(new Map());
  const day = useRef<DayColumnHandle>(null);
  useEffect(() => () => cancelTaskDrag.current?.(), []);

  const reducedMotion = useReducedMotion();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const tickTimers = useRef(new Set<number>());
  useEffect(() => { const timers = tickTimers.current; return () => timers.forEach(timer => window.clearTimeout(timer)); }, []);
  const handleToggle = (task: TaskItem, button: HTMLButtonElement) => {
    const completed = !task.completed;
    // Hold its place first, so it never jumps before the line is drawn.
    if (completed && !reducedMotion) setTicked(current => new Set(current).add(task.id));
    const saved = onEditTask(task.id, { completed, completedAt: completed ? new Date().toISOString() : undefined });
    if (!completed || reducedMotion) return;
    const release = () => setTicked(current => new Set([...current].filter(id => id !== task.id)));
    if (!saved) return release();
    const rect = button.getBoundingClientRect();
    void confetti({
      particleCount: 24, spread: 50, ticks: 120, gravity: 1.2, colors: ['#38bdf8', '#34d399', '#facc15', '#a855f7'],
      origin: { x: (rect.left + rect.width / 2) / window.innerWidth, y: (rect.top + rect.height / 2) / window.innerHeight },
    });
    const timer = window.setTimeout(() => { tickTimers.current.delete(timer); release(); }, TICK_MS);
    tickTimers.current.add(timer);
  };

  const tasksById = React.useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const parentOf = (task: TaskItem) => task.parentTaskId ? tasksById.get(task.parentTaskId) : undefined;

  const priorities = queuePriorities;
  const groupOf = taskQueuePriority;
  const [queueClock, setQueueClock] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setQueueClock(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const timeKey = `${String(queueClock.getHours()).padStart(2, '0')}:${String(queueClock.getMinutes()).padStart(2, '0')}`;
  const dayKey = localDayKey(queueClock);
  const todayKey = localDayKey(new Date());
  const focused = React.useMemo(() => minutesOnDay((sessions || []).filter(countsTowardStats), todayKey), [sessions, todayKey]);
  const { here, later, finished, mainTask } = React.useMemo(() => {
    // A task that was just ticked still counts as open until its line is drawn.
    const shown = ticked.size ? tasks.map(task => task.completed && ticked.has(task.id) ? { ...task, completed: false } : task) : tasks;
    const { ordered, main } = priorityQueue(shown, dayKey, timeKey);
    const isLater = (task: TaskItem) => !!task.scheduledDate && task.scheduledDate > dayKey;
    return {
      here: ordered.filter(task => !isLater(task)),
      later: ordered.filter(isLater).sort((a, b) => a.scheduledDate!.localeCompare(b.scheduledDate!) || (a.scheduledTime ?? '').localeCompare(b.scheduledTime ?? '')),
      finished: shown.filter(task => task.completed && (task.id === taskNavigation?.taskId ||
        (!!task.completedAt && localDayKey(new Date(task.completedAt)) === dayKey)))
        .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')),
      mainTask: main,
    };
  }, [tasks, ticked, dayKey, timeKey, taskNavigation]);

  // Spaced-repetition reviews due today or earlier.
  const dueForReview = React.useMemo(() => dueReviews(tasks, todayKey), [tasks, todayKey]);
  const GRADES: { label: string; quality: 1 | 3 | 4 | 5 }[] = [
    { label: tr("Again"), quality: 1 },
    { label: tr("Hard"), quality: 3 },
    { label: tr("Good"), quality: 4 },
    { label: tr("Easy"), quality: 5 },
  ];
  const gradeTask = (task: TaskItem, quality: 1 | 3 | 4 | 5) => {
    onEditTask(task.id, { review: gradeReview(task.review, quality, todayKey) });
  };

  const reorderTask = (sourceId: string, priority: QueuePriority, targetId?: string, after = false) => {
    if (sourceId !== targetId) onReorderTasks(sourceId, priority, targetId, after);
  };

  const startTaskDrag = (event: React.PointerEvent<HTMLDivElement>, task: TaskItem) => {
    if (event.button !== 0 || ticked.has(task.id)) return;
    if ((event.target as HTMLElement).closest('button:not(.task-row-open)')) return;
    const isLater = later.includes(task);

    let destination: { priority: QueuePriority; id?: string; after?: boolean } | null = null;
    let onDay = false;
    const aim = (x: number, y: number) => {
      onDay = !!day.current?.aim(task, x, y);
      const hit = onDay ? null : document.elementFromPoint(x, y);
      const priority = hit?.closest<HTMLElement>('[data-task-priority]')?.dataset.taskPriority as QueuePriority | undefined;
      const hoveredRow = hit?.closest<HTMLElement>('[data-queue-task-id]');
      const id = hoveredRow?.dataset.queueTaskId;
      // Another day's task can go on today's calendar, but the list has no day to give it.
      if (!priority || id === task.id || isLater) destination = null;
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
      label: stripDateSuffix(task.title) || tr("Untitled task"),
      color: modes.find(mode => mode.id === task.modeId)?.color,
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
        // Letting go is not a click.
        dragEnded.current = performance.now();
        setDraggedTaskId(null);
        setDropTarget(null);
        setDropGroup(null);
      },
    });
  };

  /** Arrows walk through the list. With Option they move the task. */
  const moveFromKeyboard = (event: React.KeyboardEvent<HTMLButtonElement>, task: TaskItem) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      setMenu({ task, at: { x: box.left + 24, y: box.bottom } });
      return;
    }
    if (!event.key.startsWith('Arrow')) return;
    const focusRow = (id: string) => document.querySelector<HTMLElement>(`#control-task-${CSS.escape(id)} .task-row-open`)?.focus();
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!event.altKey) {
      if (!step) return;
      const rows = [...document.querySelectorAll<HTMLElement>('.task-queue-section .task-row-open')].filter(row => row.getClientRects().length);
      event.preventDefault();
      rows[rows.indexOf(event.currentTarget) + step]?.focus();
      return;
    }
    if (task.completed || later.includes(task)) return;
    event.preventDefault();
    const name = stripDateSuffix(task.title);
    if (step) {
      const group = here.filter(item => groupOf(item) === groupOf(task));
      const target = group[group.findIndex(item => item.id === task.id) + step];
      if (!target) return;
      reorderTask(task.id, groupOf(task), target.id, step > 0);
      setQueueAnnouncement(language === 'ru' ? `«${name}»: ${step > 0 ? 'ниже' : 'выше'}` : `${name} moved ${step > 0 ? 'down' : 'up'}`);
    } else {
      const priority = priorities[priorities.indexOf(groupOf(task)) + (event.key === 'ArrowLeft' ? -1 : 1)];
      if (!priority) return;
      reorderTask(task.id, priority);
      setQueueAnnouncement(`${name}: ${priorityName(priority)}`);
    }
    requestAnimationFrame(() => {
      const section = document.getElementById(`control-task-${task.id}`)?.closest('details');
      if (section) section.open = true;
      focusRow(task.id);
    });
  };

  const findTime = (task: TaskItem) => {
    const date = task.scheduledDate && task.scheduledDate > todayKey ? task.scheduledDate : todayKey;
    day.current?.reveal(task.id, date);
    if (!onFindTime(task.id, date)) onNoRoom();
  };
  const nextDay = new Date(`${todayKey}T12:00:00`);
  nextDay.setDate(nextDay.getDate() + 1);
  const tomorrowKey = localDayKey(nextDay);
  const isEvening = queueClock.getHours() * 60 + queueClock.getMinutes() >= EVENING;
  const [planMenu, setPlanMenu] = useState<{ x: number; y: number } | null>(null);
  const planDay = (date: string, taskId?: string) => {
    // Where the rows are now, before any of them moves.
    const rows = new Map([...document.querySelectorAll<HTMLElement>('.task-queue-section [data-queue-task-id]')]
      .map(row => [row.dataset.queueTaskId, row.getBoundingClientRect()]));
    const planned = onPlanDay?.(date, taskId) ?? [];
    setOpened(null);
    day.current?.arrive(planned.map(item => ({ blockId: item.blockId, from: rows.get(item.taskId) })), date);
  };
  const closeTask = () => {
    const id = opened?.id;
    setOpened(null);
    if (id && !opened?.anchor) requestAnimationFrame(() => document.querySelector<HTMLElement>(`#control-task-${CSS.escape(id)} .task-row-open`)?.focus({ preventScroll: true }));
  };

  // Keep event handlers current without invalidating unchanged rows when App
  // supplies fresh callbacks. Only read this ref in event handlers.
  const actions: QueueActions = {
    startTaskDrag, moveFromKeyboard, handleToggle, findTime, onStartControlWithTask,
    openTask: task => {
      if (performance.now() - dragEnded.current < 60) return;
      setOpened(current => current?.id === task.id && !current.anchor ? null : { id: task.id });
    },
    openMenu: (task, at) => setMenu({ task, at }),
  };
  const rowActions = useRef(actions);
  useLayoutEffect(() => { rowActions.current = actions; });

  const menuGroups = ({ id }: TaskItem): MenuGroup[] => {
    const task = tasksById.get(id);
    if (!task) return [];
    const row = document.querySelector<HTMLButtonElement>(`#control-task-${CSS.escape(id)} .task-check`);
    return [
      { items: [
        { label: tr("Open"), icon: <PanelRight size={14} />, onSelect: () => setOpened({ id }) },
        ...(task.completed ? [] : [{ label: tr("Start focus"), icon: <Play size={14} />, onSelect: () => onStartControlWithTask(task) }]),
        { label: task.completed ? tr("Not done") : tr("Mark done"), icon: task.completed ? <RotateCcw size={14} /> : <Check size={14} />, onSelect: () => { if (row) handleToggle(task, row); } },
      ] },
      { items: task.completed ? [] : [
        ...(task.scheduledTime && task.scheduledDate! >= todayKey ? [] : [{ label: tr("Find a time"), icon: <CalendarClock size={14} />, onSelect: () => findTime(task) }]),
        ...(onPlanDay && (!task.scheduledDate || task.scheduledDate < tomorrowKey || (task.scheduledDate === tomorrowKey && !task.scheduledTime))
          ? [{ label: tr("Plan for tomorrow"), icon: <CalendarArrowUp size={14} />, onSelect: () => planDay(tomorrowKey, id) }] : []),
        ...(onOpenPlanner && task.source !== 'calendar' ? [{ label: tr("Schedule in Planner"), icon: <Calendar size={14} />, onSelect: () => onOpenPlanner(id) }] : []),
        ...(task.scheduledDate ? [{ label: tr("Take off the calendar"), icon: <CalendarX2 size={14} />, onSelect: () => onTakeOffCalendar(id) }] : []),
      ] },
      { items: task.completed ? [] : priorities.map(priority => ({ label: priorityName(priority), checked: groupOf(task) === priority, onSelect: () => { onEditTask(id, { priority }); } })) },
      { items: [{ label: tr("Delete"), icon: <Trash2 size={14} />, danger: true, onSelect: () => onDeleteTask(id) }] },
    ];
  };

  const rowOf = (task: TaskItem) => (
    <TaskQueueRow
      key={task.id} task={task} actions={rowActions} modes={modes} parent={parentOf(task)} todayKey={dayKey}
      main={mainTask?.id === task.id && !task.completed} open={opened?.id === task.id && !opened.anchor} ticked={ticked.has(task.id)}
      starting={isStartingSession} dragging={draggedTaskId === task.id}
      dropAfter={dropTarget?.id === task.id ? dropTarget.after : undefined}
    />
  );
  const details = openedTask && {
    ...taskActions, task: openedTask, tasks, modes, modeFolders, googleTasks, today: dayKey, starting: isStartingSession, onToggle: handleToggle, onClose: closeTask,
  };

  return (
    <div className="control-scroll-under-toolbar flex-1 flex min-h-0 overflow-hidden select-none" onKeyDown={event => {
      // Typing keeps its own Escape, and so does anything open on top of the page.
      if (event.key === 'Escape' && opened && !opened.anchor && !event.defaultPrevented && !draggedTaskId) closeTask();
    }}>
      <div data-drag-scroll className="control-scroll-inset task-list-pane flex-1 overflow-y-auto min-w-0">
      <div className="control-page-flow flex flex-col max-w-5xl mx-auto w-full">
        <header className="control-page-header">
          <div className="task-hero-copy">
            <h1 className="control-page-title">{tr("Tasks")}</h1>
            <p className="task-hero-summary control-metrics">
              {queueClock.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })}{focused > 0 && (language === 'ru' ? ` · ${focused} мин в фокусе` : ` · ${focused} min focused`)}
            </p>
          </div>
          <div className="task-hero-actions">
            {onPlanDay && <button type="button" onClick={() => planDay(isEvening ? tomorrowKey : todayKey)} className="control-quiet-button task-plan-button" title={tr("Right-click to choose the day")}
              onContextMenu={event => { event.preventDefault(); setPlanMenu({ x: event.clientX, y: event.clientY }); }}
              onKeyDown={event => {
                if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
                event.preventDefault();
                const box = event.currentTarget.getBoundingClientRect();
                setPlanMenu({ x: box.left, y: box.bottom + 4 });
              }}><Calendar size={15} aria-hidden="true" /> {isEvening ? tr("Plan tomorrow") : tr("Plan my day")}</button>}
            {obsidianConfig?.enabled && <button onClick={handleManualSyncObsidian} disabled={isSyncingObsidian} aria-busy={isSyncingObsidian} className="control-quiet-button"><FolderSync size={15} className={isSyncingObsidian ? 'animate-spin' : ''} aria-hidden="true" />{isSyncingObsidian ? tr("Syncing…") : tr("Sync Obsidian")}</button>}
            {obsidianFeedback && <span className="task-sync-status" role="status">{obsidianFeedback}</span>}
          </div>
        </header>

        <div className="task-queue">
            {/* In a narrow window the details lie over this field, so they make room for it. */}
            <div onFocus={() => { if (window.innerWidth < 900) setOpened(null); }}>
              <TaskComposer modes={modes} modeFolders={modeFolders} onAddTask={onAddTask} onStartControlWithTask={onStartControlWithTask} />
            </div>

            <UnsentGoogleTasks status={googleTasks} />

            {dueForReview.length > 0 && (
              <section className="task-priority-group task-reviews" aria-labelledby="task-reviews-heading">
                <h2 id="task-reviews-heading">{language === 'ru' ? 'К повторению' : 'To review'}</h2>
                {dueForReview.map(task => (
                  <div key={task.id} className="task-review-row">
                    <span>{stripDateSuffix(task.title)}</span>
                    {GRADES.map(grade => (
                      <button key={grade.label} type="button" onClick={() => gradeTask(task, grade.quality)}
                        aria-label={`${stripDateSuffix(task.title)}: ${grade.label}`}>{grade.label}</button>
                    ))}
                    <button type="button" className="task-row-play" disabled={isStartingSession} title={tr("Start a control session on this review")}
                      aria-label={`${tr("Start a control session on this review")}: ${stripDateSuffix(task.title)}`} onClick={() => onStartControlWithTask(task)}><Play size={13} fill="currentColor" aria-hidden="true" /></button>
                  </div>
                ))}
              </section>
            )}

            <Glide as="section" aria-label={tr("Tasks")} className="task-queue-section" order={[here, later, finished, !!draggedTaskId]} landing={landing} fadeOut>
              <span id="task-queue-keyboard-help" className="sr-only">{tr("Press the up and down arrows to walk through the list. Hold Option or Alt with the arrows to move the task, or left and right to change its priority.")}</span>
              <span className="sr-only" role="status" aria-live="polite">{queueAnnouncement}</span>
              {!here.length && !draggedTaskId && <p className="task-queue-empty">{tr("Nothing left to do today.")}</p>}
              {priorities.map(priority => {
                const group = here.filter(task => groupOf(task) === priority);
                if (!group.length && !draggedTaskId) return null;
                return <details key={priority} open data-task-priority={priority} data-drop-here={dropGroup === priority || undefined} className={`task-priority-group task-priority-${priority}`}>
                  <summary data-glide={`group-${priority}`} aria-label={`${tr("Priority")}: ${priorityName(priority)}`}>{priorityName(priority)}</summary>
                  <div className="task-priority-list">
                    {group.map(rowOf)}
                    {group.length === 0 && <div className="task-priority-empty">{tr("Drop a task here")}</div>}
                  </div>
                </details>;
              })}
              {later.length > 0 && <details open className="task-priority-group task-priority-later">
                <summary data-glide="group-later">{tr("Later")}</summary>
                <div className="task-priority-list">{later.map(rowOf)}</div>
              </details>}
              {finished.length > 0 && <details open className="task-priority-group task-priority-done">
                <summary data-glide="group-done">{tr("Done today")} <span>{finished.length}</span><ChevronDown size={14} aria-hidden="true" /></summary>
                <div className="task-priority-list">{finished.map(rowOf)}</div>
                <button type="button" className="task-panel-link" onClick={() => onClearCompletedTasks(finished.map(task => task.id))}>{tr("Clear")}</button>
              </details>}
            </Glide>
        </div>
      </div>

      </div>
      {plans && onSavePlan && <DayColumn ref={day} tasks={tasks} modes={modes} plans={plans} onSavePlan={onSavePlan}
        modeFolders={modeFolders} held={!!draggedTaskId} onOpenTask={(task, anchor) => setOpened({ id: task.id, anchor })}
        onTakeOffCalendar={onTakeOffCalendar} onStartControlWithTask={onStartControlWithTask}
        panel={details && !opened?.anchor ? <TaskPanel key={openedTask.id} {...details} /> : null} />}

      {details && opened?.anchor && <TaskCard key={openedTask.id} {...details} anchor={opened.anchor} />}
      {planMenu && <Menu label={tr("Plan my day")} at={planMenu} onClose={() => setPlanMenu(null)} groups={[{ items: [
        { label: tr("Plan today"), icon: <Calendar size={14} />, onSelect: () => planDay(todayKey) },
        { label: tr("Plan tomorrow"), icon: <CalendarArrowUp size={14} />, onSelect: () => planDay(tomorrowKey) },
      ] }]} />}
      {menu && <Menu label={stripDateSuffix(menu.task.title)} at={menu.at} groups={menuGroups(menu.task)} onClose={() => setMenu(null)} />}
    </div>
  );
};

const priorityName = (priority: QueuePriority) => ({ high: tr("High"), medium: tr("Medium"), low: tr("Low") })[priority];
