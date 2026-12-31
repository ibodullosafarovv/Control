import { tr } from '../language';
import { useEffect, useEffectEvent, useState } from 'react';
import type { DayPlan, ModeFolder, ScheduleBlock, ScheduleBlockKind, StudyMode, TaskItem } from '../types';
import { endsTooEarly } from '../features/planner/eventTimes';
import { removeBlock } from '../features/planner/removeBlock';
import { taskForPlannerBlock } from '../features/planner/savePlan';
import type { PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { formatTime12h, hhmmToMinutes, minutesToHHMM } from '../services/calendarGrid';
import { useGoogleSyncStatus } from '../services/googleSync';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import { blockKindOf } from '../services/scheduleBlockKind';
import { fitBlockToTiming, taskBlockName, taskTiming, timingFromBlock, timingWall, type TaskTiming } from '../services/taskTiming';
import { stripDateSuffix } from '../services/taskTitles';
import { Card, CardRow, type CardAnchor } from './Card';
import { ModeSelect } from './ModeSelect';
import { TaskTimeFields } from './TaskTimeFields';
import { TimePicker } from './TimePicker';

/** An existing block, or the empty time a new one starts from. */
export type CardTarget = { block: ScheduleBlock } | { block?: undefined; date: string; start: number; end: number; allDay?: boolean; kind?: ScheduleBlockKind };
export interface BlockDraft { date: string; start: number; end: number; title: string; color: string }

const eventColors = () => [
  { name: tr("Blue"), value: '#38bdf8' }, { name: tr("Green"), value: '#10b981' },
  { name: tr("Amber"), value: '#f59e0b' }, { name: tr("Purple"), value: '#8b5cf6' },
  { name: tr("Rose"), value: '#f43f5e' }, { name: tr("Pink"), value: '#ec4899' },
  { name: tr("Cyan"), value: '#06b6d4' }, { name: tr("Lime"), value: '#84cc16' },
  { name: tr("Slate"), value: '#64748b' },
];

interface BlockCardProps {
  target: CardTarget;
  anchor: CardAnchor;
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  tasks: TaskItem[];
  plans: Record<string, DayPlan>;
  persistBlocksForDate: (date: string, blocks: ScheduleBlock[], options?: PlannerSaveOptions) => void;
  onClose: () => void;
  /** Where a new block would go, so the calendar can show it. */
  onDraft?: (draft: BlockDraft | null) => void;
}

/** One planned thing on a small card. Clicking away keeps the changes, Escape drops them. */
export function BlockCard({ target, anchor, modes, modeFolders, tasks, plans, persistBlocksForDate, onClose, onDraft }: BlockCardProps) {
  // What was opened. Newer data must not replace what is being typed.
  const [editing] = useState(() => target.block && { block: target.block, task: taskForPlannerBlock(tasks, target.block) });
  const block = editing?.block;
  const task = editing?.task;
  const firstDate = target.block ? target.block.date : target.date;
  const [title, setTitle] = useState(task ? stripDateSuffix(task.title) : block?.modeName ?? '');
  const [kind, setKind] = useState<ScheduleBlockKind>(target.block ? blockKindOf(target.block) : target.kind ?? 'task');
  const [date, setDate] = useState(firstDate);
  const [allDay, setAllDay] = useState(!!(target.block ? target.block.allDay : target.allDay));
  const [start, setStart] = useState(target.block ? target.block.allDay ? '09:00' : target.block.startTime : minutesToHHMM(target.start));
  const [end, setEnd] = useState(target.block ? target.block.allDay ? '10:00' : target.block.endTime : minutesToHHMM(target.end));
  const [modeId, setModeId] = useState(task && block?.status !== 'completed' ? task.modeId ?? '' : block?.modeId ?? '');
  const [color, setColor] = useState(block?.modeColor || modes.find(mode => mode.id === block?.modeId)?.color || '');
  // Length of a task being created here. An existing task keeps its own.
  const [newTiming, setNewTiming] = useState<TaskTiming>(() => target.block
    ? timingFromBlock(target.block) ?? taskTiming({}, modes)
    : { ...taskTiming({}, modes), work: Math.max(1, Math.min(target.end, 24 * 60 - 1) - target.start), cycles: 1 });
  const googleStatus = useGoogleSyncStatus();

  const mode = kind === 'event' ? undefined : modes.find(item => item.id === modeId);
  const isTask = kind === 'task';
  // A finished block is history: keep the length it ran for.
  const timing = (block?.status === 'completed' ? timingFromBlock(block) : undefined) ?? (task ? taskTiming(task, modes) : newTiming);
  const taskEnd = hhmmToMinutes(start) + (block?.cycleIndex != null ? timing.work : timingWall(timing));
  const overflow = isTask && !allDay && taskEnd > 24 * 60 - 1;
  const tooEarly = !isTask && endsTooEarly({ startTime: start, endTime: end, allDay }, block && blockKindOf(block) !== 'task' ? block : undefined);

  const form = JSON.stringify([title, kind, date, allDay, start, end, modeId, color, newTiming]);
  const [opened] = useState(form);

  const showDraft = useEffectEvent(() => onDraft?.(block || allDay ? null : {
    date: date || firstDate, start: hhmmToMinutes(start), end: isTask ? Math.min(24 * 60, taskEnd) : hhmmToMinutes(end),
    title: title.trim() || (isTask ? tr("New task") : tr("New event")), color: isTask ? mode?.color ?? '' : color,
  }));
  useEffect(() => showDraft(), [form]);
  const clearDraft = useEffectEvent(() => onDraft?.(null));
  useEffect(() => () => clearDraft(), []);

  const changeKind = (next: ScheduleBlockKind) => {
    if (next === kind) return;
    // Carry the length across: an event types its end, a task its minutes.
    if (isTask) setEnd(minutesToHHMM(Math.min(24 * 60 - 1, taskEnd)));
    else if (next === 'task') {
      const length = hhmmToMinutes(end) - hhmmToMinutes(start);
      if (length > 0) setNewTiming({ ...newTiming, work: length, cycles: 1 });
    }
    setKind(next);
  };

  // An event is exactly its start and end. A task block starts where it is
  // placed and gets its length from the task, so plan and timer always agree.
  const save = (): boolean => {
    if (overflow || tooEarly) return false;
    if (block && (form === opened || !plans[block.date]?.blocks.some(item => item.id === block.id))) { onClose(); return true; }
    const day = date || firstDate;
    const name = (isTask && task && taskBlockName(title.trim() || task.title, block ?? {})) || title.trim() || mode?.name ||
      (kind === 'reminder' ? tr("Reminder") : kind === 'event' ? tr("Event") : tr("Planned task"));
    // Preserve a template's timer-off rest block when its mode is unchanged;
    // switching a free block to a mode turns the timer back on. Calendar-only
    // entries never run a timer.
    const timerEnabled = !isTask || allDay || !mode ? false : block?.modeId && !block.allDay ? block.timerEnabled : undefined;
    const draft: ScheduleBlock = {
      ...block,
      id: block?.id ?? `block-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      date: day,
      startTime: allDay ? '00:00' : start,
      endTime: allDay ? '23:59' : end,
      allDay: allDay || undefined,
      status: block?.status ?? 'approved',
      kind,
      modeId: mode?.id || '',
      modeName: name,
      modeIcon: mode?.icon || '',
      modeColor: kind === 'event' ? color : mode?.color || '',
      workDuration: 0,
      breakDuration: 0,
      cycles: 1,
      timerEnabled,
    };
    const next = isTask ? fitBlockToTiming(draft, timing) : draft;
    if (!next) return false;
    if (block && (!!block.allDay !== allDay || (allDay && block.date !== day))) {
      next.googleStart = undefined;
      next.googleEnd = undefined;
    }
    const destination = isTask && !block?.taskId ? defaultGoogleTaskDestination(googleStatus.tasks) : undefined;
    const blocks = plans[day]?.blocks ?? [];
    persistBlocksForDate(day, block?.date === day ? blocks.map(item => item.id === next.id ? next : item) : [...blocks, next], {
      googleTask: destination && { blockId: next.id, destination },
      newTaskTiming: isTask && !allDay ? { blockId: next.id, timing } : undefined,
      editedBlock: block,
      expectedTask: task,
      movedFrom: block && block.date !== day ? { date: block.date, blockId: next.id } : undefined,
    });
    onClose();
    return true;
  };

  const leave = () => {
    // Empty time that was never named was only looked at.
    if (!block && !title.trim()) { onClose(); return true; }
    return save();
  };

  const remove = () => { if (block && removeBlock(block, plans, persistBlocksForDate)) onClose(); };

  return (
    <Card label={block ? tr("Edit day plan item") : tr("Add to day plan")} anchor={anchor} onCancel={onClose} onLeave={leave} onSubmit={save}>
      <div className="control-card-kind">
        <button type="button" aria-pressed={isTask} title={tr("Appears in Tasks; runs the Control timer and blocking when a mode is chosen.")} onClick={() => changeKind('task')}>{tr("Task")}</button>
        <button type="button" aria-pressed={kind === 'event'} title={tr("Calendar only — no task, no timer, no notification.")} onClick={() => changeKind('event')}>{tr("Event")}</button>
      </div>
      <input className="control-card-title" type="text" aria-label={tr("Title")} placeholder={isTask ? tr("New task") : kind === 'event' ? tr("New event") : tr("Reminder")}
        value={title} onChange={event => setTitle(event.target.value)} data-dialog-initial-focus />
      {kind === 'event' ? (
        <div className="control-card-colors" role="group" aria-label={tr("Color")}>
          {[{ name: tr("Default color"), value: '' }, ...eventColors()].map(item => (
            <button key={item.value} type="button" aria-label={item.name} aria-pressed={color === item.value} title={item.name}
              onClick={() => setColor(item.value)} className="color-swatch" style={{ backgroundColor: item.value || 'var(--control-accent)' }} />
          ))}
        </div>
      ) : <CardRow label={tr("Mode")}><ModeSelect modes={modes} folders={modeFolders} value={modeId} onChange={setModeId} /></CardRow>}
      {kind !== 'reminder' && block?.cycleIndex == null && (
        <CardRow label={tr("All day")}><input type="checkbox" checked={allDay} onChange={event => setAllDay(event.target.checked)} /></CardRow>
      )}
      <CardRow label={tr("Date")}><input type="date" value={date} onChange={event => setDate(event.target.value)} /></CardRow>
      {!allDay && (
        <div className="control-card-row">
          <span>{tr("Time")}</span>
          <div className="control-card-times">
            <TimePicker label={tr("Start time")} value={start} onChange={event => setStart(event.target.value)} />
            <span aria-hidden="true">–</span>
            {isTask ? <span className="px-2 font-semibold tabular-nums">{overflow ? '' : formatTime12h(minutesToHHMM(taskEnd))}</span>
              : <TimePicker label={tr("End time")} value={end} onChange={event => setEnd(event.target.value)} />}
          </div>
        </div>
      )}
      {isTask && !allDay && (task
        ? <p className="control-card-note">{tr("Change its time in Tasks.")}</p>
        : <div className="control-card-lengths"><TaskTimeFields compact value={newTiming} onChange={setNewTiming} /></div>)}
      {overflow && <p role="alert" className="control-card-note">{tr("Doesn't fit before midnight. Choose an earlier start.")}</p>}
      {tooEarly && <p role="alert" className="control-card-note">{tr("The end must be after the start. Choose a later end time.")}</p>}
      <div className="control-card-actions">
        {block && <button type="button" className="is-delete" onClick={remove}>{tr("Delete")}</button>}
        <button type="submit" className="is-done" disabled={overflow || tooEarly}>{block ? tr("Done") : tr("Add")}</button>
      </div>
    </Card>
  );
}
