import { language, modeLabel, tr } from '../language';
import React, { memo } from 'react';
import { Check, Play } from 'lucide-react';
import type { TaskItem, StudyMode } from '../types';
import { formatTime12h } from '../services/calendarGrid';
import { formatDay, nearDay } from '../services/formatDate';
import { stripDateSuffix } from '../services/taskTitles';
import { formatTiming, taskTiming } from '../services/taskTiming';

export interface QueueActions {
  startTaskDrag: (event: React.PointerEvent<HTMLDivElement>, task: TaskItem) => void;
  moveFromKeyboard: (event: React.KeyboardEvent<HTMLButtonElement>, task: TaskItem) => void;
  handleToggle: (task: TaskItem, button: HTMLButtonElement) => void;
  openTask: (task: TaskItem) => void;
  openMenu: (task: TaskItem, at: { x: number; y: number }) => void;
  findTime: (task: TaskItem) => void;
  onStartControlWithTask: (task: TaskItem) => void;
}

interface QueueRowProps {
  task: TaskItem;
  modes: StudyMode[];
  parent?: TaskItem;
  actions: React.RefObject<QueueActions>;
  todayKey: string;
  main?: boolean;
  /** Its details are open. */
  open: boolean;
  /** Just ticked, still in its old place. */
  ticked?: boolean;
  starting?: boolean;
  dragging?: boolean;
  dropAfter?: boolean;
}

/** One task on one line. Grab it anywhere to move it, click it to open it. */
export const TaskQueueRow = memo(function TaskQueueRow({
  task, actions, modes, parent, todayKey, main, open, ticked, starting, dragging, dropAfter,
}: QueueRowProps) {
  const title = stripDateSuffix(task.title) || tr("Untitled task");
  const mode = modes.find(item => item.id === task.modeId);
  const done = task.completed;
  const day = task.scheduledDate;
  const late = !done && !!day && day < todayKey;
  const length = formatTiming(taskTiming(task, modes));
  const under = [
    main && mode && modeLabel(mode),
    main && length,
    parent && (language === 'ru' ? `Часть задачи «${stripDateSuffix(parent.title)}»` : `Part of “${stripDateSuffix(parent.title)}”`),
  ].filter(Boolean).join(' · ');

  return (
    <div
      id={`control-task-${task.id}`} tabIndex={-1} className="task-queue-row"
      data-queue-task-id={done ? undefined : task.id} data-glide={task.id} data-glide-out
      data-drop={dropAfter === undefined ? undefined : dropAfter ? 'after' : 'before'}
      data-main={main || undefined} data-open={open || undefined} data-done={done || undefined}
      data-ticked={ticked || undefined} data-held={dragging || undefined}
      onPointerDown={event => { if (!done) actions.current.startTaskDrag(event, task); }}
      onClick={event => { if (!(event.target as HTMLElement).closest('button:not(.task-row-open)')) actions.current.openTask(task); }}
      onContextMenu={event => { event.preventDefault(); actions.current.openMenu(task, { x: event.clientX, y: event.clientY }); }}
    >
      <button type="button" className="task-check" aria-label={done ? `${tr("Not done")}: ${title}` : `${tr("Mark done")}: ${title}`} title={done ? tr("Not done") : tr("Mark done")}
        onClick={event => actions.current.handleToggle(task, event.currentTarget)}><Check size={11} strokeWidth={3} aria-hidden="true" /></button>
      <button type="button" className="task-row-open" aria-expanded={open} aria-describedby={done ? undefined : 'task-queue-keyboard-help'}
        onKeyDown={event => actions.current.moveFromKeyboard(event, task)}>
        <span className="task-row-title"><span>{title}</span></span>
        {under && <small>{under}</small>}
      </button>
      {!main && <span className="task-row-mode" style={{ background: mode?.color }} title={mode && modeLabel(mode)} />}
      {done ? null : <>
        <span className="task-row-when">
          {late ? <button type="button" data-late onClick={() => actions.current.findTime(task)} title={tr("Find a time today")}
              aria-label={language === 'ru' ? `${title}: ${nearDay(day)}. Найти время сегодня` : `${title} was for ${nearDay(day)}. Find a time today`}>{shortDay(day)}</button>
            : day && day > todayKey ? <span>{shortDay(day)}</span>
            : task.scheduledTime ? <span>{formatTime12h(task.scheduledTime)}</span>
            : <button type="button" data-quiet={day ? undefined : true} onClick={() => actions.current.findTime(task)} title={tr("Find a time today")} aria-label={`${tr("Find a time today")}: ${title}`}>{day ? tr("Today") : tr("Plan")}</button>}
        </span>
      </>}
      {!main && <span className="task-row-length">{length}</span>}
      {!done && (main
          ? <button type="button" className="task-primary-button task-start-button" disabled={starting} onClick={() => actions.current.onStartControlWithTask(task)}><Play size={13} fill="currentColor" aria-hidden="true" />{tr("Start focus")}</button>
          : <button type="button" className="task-row-play" disabled={starting} title={tr("Start focus")} aria-label={`${tr("Start focus")}: ${title}`} onClick={() => actions.current.onStartControlWithTask(task)}><Play size={13} fill="currentColor" aria-hidden="true" /></button>)}
    </div>
  );
});

/** "Yesterday", "Tomorrow", or the date without its weekday so it fits the column. */
function shortDay(day: string): string {
  const near = nearDay(day);
  return near === formatDay(day) ? near.replace(/^\p{L}+,? (?=\d|\p{L})/u, '') : near;
}
