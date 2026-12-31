import { modeLabel, tr } from '../language';
import { useRef, type PointerEvent, type RefObject } from 'react';
import { queuePriorities, taskQueuePriority } from '../services/taskPriorityQueue';
import { nearDay } from '../services/formatDate';
import { formatTiming, taskTiming } from '../services/taskTiming';
import { stripDateSuffix } from '../services/taskTitles';
import type { StudyMode, TaskItem } from '../types';
import { Glide } from './Glide';
import './Tasks.css';

interface PlannerToPlanProps {
  sideRef: RefObject<HTMLElement | null>;
  tasks: TaskItem[];
  modes: StudyMode[];
  heldId?: string;
  /** The task being placed or read. */
  openId?: string;
  /** A planned task is held over the list. */
  receiving: boolean;
  /** Keeps the list open in a narrow window. */
  open: boolean;
  /** Starts carrying a task. The callback says when the hand let go. */
  onCarry: (event: PointerEvent, task: TaskItem, onEnd: () => void) => void;
  onOpen: (task: TaskItem) => void;
  onMenu: (task: TaskItem, at: { x: number; y: number }) => void;
}

/** Tasks that still need a time, beside the calendar. */
export function PlannerToPlan({ sideRef, tasks, modes, heldId, openId, receiving, open, onCarry, onOpen, onMenu }: PlannerToPlanProps) {
  const dragEnded = useRef(-Infinity);
  return (
    <aside ref={sideRef} className="day-side planner-side" data-open={open || receiving || undefined} data-drop-here={receiving || undefined} aria-label={tr("To plan")}>
      <h2 className="control-section-title">{tr("To plan")}</h2>
      <span className="planner-side-count" aria-hidden="true">{tasks.length || ''}</span>
      <Glide className="planner-side-list" data-drag-scroll order={[tasks.map(task => task.id).join(), !!heldId]} fadeOut>
        {queuePriorities.map(priority => {
          const group = tasks.filter(task => taskQueuePriority(task) === priority);
          return group.length > 0 && (
            <div key={priority} role="group" aria-label={`${tr("Priority")}: ${{ high: tr("High"), medium: tr("Medium"), low: tr("Low") }[priority]}`} className={`task-priority-group task-priority-${priority}`}>
              {group.map(task => {
                const mode = modes.find(item => item.id === task.modeId);
                const title = stripDateSuffix(task.title) || tr("Untitled task");
                return (
                  <div key={task.id} className="task-queue-row" data-backlog-task={task.id} data-glide={`plan-${task.id}`} data-glide-out
                    data-held={heldId === task.id || undefined} data-open={openId === task.id || undefined}
                    onPointerDown={event => onCarry(event, task, () => { dragEnded.current = performance.now(); })}
                    // Letting go is not a click.
                    onClick={() => { if (performance.now() - dragEnded.current > 60) onOpen(task); }}
                    onContextMenu={event => { event.preventDefault(); onMenu(task, { x: event.clientX, y: event.clientY }); }}>
                    <span className="task-row-mode" style={{ background: mode?.color }} title={mode && modeLabel(mode)} />
                    <button type="button" className="task-row-open" title={title}>
                      <span className="task-row-title">{title}</span>
                      {task.scheduledDate && <small>{nearDay(task.scheduledDate)}</small>}
                    </button>
                    <span className="task-row-length">{formatTiming(taskTiming(task, modes))}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
        {!tasks.length && <p className="task-queue-empty">{tr("All tasks scheduled!")}</p>}
      </Glide>
    </aside>
  );
}
