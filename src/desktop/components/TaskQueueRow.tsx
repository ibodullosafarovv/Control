import { tr } from '../language';
import React, { memo, useState } from 'react';
import { Calendar, Check, GripVertical, Pencil, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { TaskItem, StudyMode, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { stripDateSuffix } from '../services/taskTitles';
import { checkQuestionDensity } from '../services/sessionFlow';
import { startReviewing } from '../services/reviews';
import { formatDay } from '../services/formatDate';
import { formatTime12h } from '../services/calendarGrid';
import { formatTiming, taskTiming } from '../services/taskTiming';

export interface QueueActions {
  startTaskDrag: (event: React.PointerEvent<HTMLDivElement>, task: TaskItem) => void;
  moveFromKeyboard: (event: React.KeyboardEvent<HTMLButtonElement>, task: TaskItem) => void;
  handleToggle: (task: TaskItem, button: HTMLButtonElement) => void;
  setEditingTask: (task: TaskItem, x?: number) => void;
  removeSpazioLink: (task: TaskItem) => void;
  onStartControlWithTask: (task: TaskItem) => void;
  onOpenPlanner?: (taskId: string) => void;
  onUpdateTask: (task: TaskItem, expected: TaskItem) => boolean;
  onDeleteTask: (taskId: string) => void;
}

interface TaskDetailsProps {
  task: TaskItem;
  modes: StudyMode[];
  parent?: TaskItem;
  list?: string;
}

interface QueueRowProps extends TaskDetailsProps {
  actions: React.RefObject<QueueActions>;
  theme: ThemeId;
  todayKey: string;
  main: boolean;
  due: boolean;
  extraCycles?: number;
  canSchedule: boolean;
  starting: boolean;
  dragging: boolean;
  dropAfter?: boolean;
}

export function TaskDetails({ task, modes, parent, list }: TaskDetailsProps) {
  const schedule = task.scheduledDate
    ? `${formatDay(task.scheduledDate)} · ${task.scheduledTime ? formatTime12h(task.scheduledTime) : tr("Date only")}` : undefined;
  const text = [
    !task.completed && formatTiming(taskTiming(task, modes)),
    task.googleTask && (list || 'Google Tasks'),
    schedule,
    parent && `Subtask of ${parent.title}`,
  ].filter(Boolean).join(' · ');
  return text ? <span className="block text-[11px]">{text}</span> : null;
}

export const TaskQueueRow = memo(function TaskQueueRow({
  task, actions, theme, modes, parent, list, todayKey, main, due, extraCycles,
  canSchedule, starting, dragging, dropAfter,
}: QueueRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const currentTheme = THEMES[theme];
  const title = stripDateSuffix(task.title);

  return (
    <div
      id={`control-task-${task.id}`}
      tabIndex={-1}
      data-queue-task-id={task.id}
      data-glide={task.id}
      data-glide-out
      data-drop={dropAfter === undefined ? undefined : dropAfter ? 'after' : 'before'}
      onPointerDown={event => actions.current.startTaskDrag(event, task)}
      className={`task-queue-row liquid-glass-card group cursor-grab active:cursor-grabbing ${main ? 'task-main-priority' : ''}`}
      style={{ opacity: dragging ? 0.35 : 1 }}
    >
      <div className="flex items-center space-x-3 flex-1 min-w-0">
        <button type="button" data-task-drag-handle className="grid w-5 min-h-8 place-items-center ui-radius-control shrink-0 cursor-grab active:cursor-grabbing opacity-70 group-hover:opacity-100 focus:opacity-100 transition-opacity"
          style={{ color: currentTheme.textMuted }} title={tr("Drag to move; use up and down to reorder, left and right to change priority")}
          aria-describedby="task-queue-keyboard-help"
          aria-label={`Reorder ${title}`}
          onKeyDown={event => actions.current.moveFromKeyboard(event, task)}
        ><GripVertical className="w-4 h-4" /></button>
        <button
          onClick={event => actions.current.handleToggle(task, event.currentTarget)}
          className="task-check"
          aria-label={`Complete ${title}`}
          title={tr("Mark done")}
        >
          <Check size={12} aria-hidden="true" />
        </button>

        <div className="flex items-center space-x-2 flex-1 min-w-0">
          <div className="min-w-0">
            <span
              onDoubleClick={event => actions.current.setEditingTask(task, event.clientX)}
              className="task-row-title min-w-0 wrap-anywhere cursor-pointer hover:underline"
              style={{ color: currentTheme.textPrimary }}
              title={tr("Double click to edit")}
            >
              {title || tr("Untitled task")}
            </span>
            <TaskDetails task={task} modes={modes} parent={parent} list={list} />
          </div>
          {due && <span className="text-xs text-violet-500 shrink-0">{tr("Review due")}</span>}
        </div>
      </div>

      <div className="task-row-actions">
        {main && <button type="button" className="task-primary-button task-start-button" disabled={starting} onClick={() => actions.current.onStartControlWithTask(task)}><Play size={14} fill="currentColor" /> {tr("Start focus")}</button>}
        {canSchedule && <button type="button" onClick={() => actions.current.onOpenPlanner?.(task.id)} className="control-quiet-button" aria-label={`Schedule ${title} in Planner`} title={tr("Schedule in Planner")}><Calendar size={14} /><span className="task-schedule-label">{tr("Schedule")}</span></button>}

        <details className="task-row-options relative" onToggle={event => setMenuOpen(event.currentTarget.open)}>
          <summary aria-label={`More options for ${title}`} title={tr("More task options")}>···</summary>
          {menuOpen && <div className="task-row-menu">
            {task.spazioProjectId && (
              <button type="button" className="control-quiet-button" onClick={() => actions.current.removeSpazioLink(task)}>{tr("Remove Spazio link")}</button>
            )}
            <div className="flex items-center gap-2">
              {task.review ? (
                <span className="control-quiet-button" title={`Repeats every ${task.review.intervalDays}d`}>
                  <RotateCcw size={14} aria-hidden="true" /><span>{tr("Review")}</span>
                </span>
              ) : (
                <button type="button" className="control-quiet-button" onClick={() => actions.current.onUpdateTask(startReviewing(task, todayKey), task)} title={tr("Repeat as a review task (spaced repetition)")}>
                  <RotateCcw size={14} aria-hidden="true" /><span>{tr("Review")}</span>
                </button>
              )}
              <button type="button" className="control-icon-button" onClick={() => actions.current.setEditingTask(task)} aria-label={tr("Edit task")} title={tr("Edit task")}>
                <Pencil size={14} aria-hidden="true" />
              </button>
            </div>
            {(((task.cycles || 0) > 1 && (task.cyclesCompleted || 0) > 0) || extraCycles !== undefined) && (
              <span
                className="inline-flex items-center px-2 py-0.5 ui-radius-control text-[10px] font-mono shrink-0 text-sky-400"
                style={{ backgroundColor: 'rgba(56,189,248,0.12)' }}
                title={`${task.cyclesCompleted || 0} of ${task.cycles || 1} planned cycles done${extraCycles !== undefined ? `, plus ${extraCycles} extra` : ''}. ${(task.cyclesCompleted || 0) >= (task.cycles || 1) ? tr("Starting again runs an extra cycle.") : `Starting resumes at cycle ${(task.cyclesCompleted || 0) + 1}.`}`}
              >
                {`${task.cyclesCompleted || 0}/${task.cycles || 1} ✓${extraCycles !== undefined ? ` +${extraCycles} extra` : ''}`}
              </span>
            )}
            <TaskTime task={task} modes={modes} theme={theme} />
            <button
              type="button"
              onClick={() => actions.current.onDeleteTask(task.id)}
              className="control-quiet-button hover:text-rose-500"
              aria-label={`Delete ${title}`}
            >
              <Trash2 size={14} aria-hidden="true" /><span>{tr("Delete")}</span>
            </button>
          </div>}
        </details>
      </div>
    </div>
  );
});

function TaskTime({ task, modes, theme }: Pick<QueueRowProps, 'task' | 'modes' | 'theme'>) {
  const timing = taskTiming(task, modes);
  const planned = timing.work * timing.cycles;
  const actual = task.controlMinutes || 0;
  const density = task.targetCount != null ? checkQuestionDensity(task.targetCount, task.targetCountLabel, planned) : null;
  return (
    <span
      className="inline-flex items-center font-mono text-[10px] shrink-0"
      style={{ color: THEMES[theme].textMuted }}
      title={`Takes ${formatTiming(timing)}${actual > 0 ? ` · ${actual}m controlled so far` : ''}`}
    >
      {task.targetCount != null && <><span className={density ? 'text-amber-500 font-bold' : ''}>{task.doneCount || 0}/{task.targetCount} {task.targetCountLabel || 'items'}</span><span className="opacity-50">&nbsp;·&nbsp;</span></>}
      <span>{formatTiming(timing)}</span>
      {actual > 0 && <><span className="opacity-50">&nbsp;·&nbsp;</span><span style={{ color: `color-mix(in srgb, ${actual > planned ? '#f59e0b' : '#10b981'} 45%, currentColor)` }}>{actual}{tr("m done")}</span></>}
      {density ? <span className="text-amber-500">&nbsp;⚠ dense</span> : null}
    </span>
  );
}
