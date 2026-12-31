import { tr } from '../language';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { DayPlan, ModeFolder, ScheduleBlock, ScheduleBlockKind, StudyMode, TaskItem } from '../types';
import { endsTooEarly } from '../features/planner/eventTimes';
import { removeBlock } from '../features/planner/removeBlock';
import { taskForPlannerBlock } from '../features/planner/savePlan';
import type { PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { formatTime12h, hhmmToMinutes, minutesToHHMM } from '../services/calendarGrid';
import { useGoogleSyncStatus } from '../services/googleSync';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import { blockKindOf, SCHEDULE_BLOCK_KIND_LABELS, SCHEDULE_BLOCK_KIND_ORDER } from '../services/scheduleBlockKind';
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

interface Form {
  title: string;
  kind: ScheduleBlockKind;
  date: string;
  allDay: boolean;
  start: string;
  end: string;
  modeId: string;
  color: string;
  /** Length of a task being created here. An existing task keeps its own. */
  timing: TaskTiming;
}

const LAST_MINUTE = 24 * 60 - 1;
/** Typing is saved once it rests this long. */
const REST_MS = 450;
const newId = () => `block-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

function formOf(target: CardTarget, task: TaskItem | undefined, modes: StudyMode[]): Form {
  const { block } = target;
  if (!block) {
    return {
      title: '', kind: target.kind ?? 'event', date: target.date, allDay: !!target.allDay, start: minutesToHHMM(target.start), end: minutesToHHMM(target.end),
      modeId: '', color: '', timing: { ...taskTiming({}, modes), work: Math.max(1, Math.min(target.end, LAST_MINUTE) - target.start), cycles: 1 },
    };
  }
  return {
    title: task ? stripDateSuffix(task.title) : block.modeName, kind: blockKindOf(block), date: block.date, allDay: !!block.allDay,
    start: block.allDay ? '09:00' : block.startTime, end: block.allDay ? '10:00' : block.endTime,
    modeId: task && block.status !== 'completed' ? task.modeId ?? '' : block.modeId,
    color: block.modeColor || modes.find(mode => mode.id === block.modeId)?.color || '', timing: timingFromBlock(block) ?? taskTiming({}, modes),
  };
}

/** One planned thing on a small card. An existing one saves as it changes. A new one is added once it has a name. */
export function BlockCard({ target, anchor, modes, modeFolders, tasks, plans, persistBlocksForDate, onClose, onDraft }: BlockCardProps) {
  const id = target.block?.id;
  // As it is now, so a save never puts back something that changed meanwhile.
  const block = id ? Object.values(plans).flatMap(plan => plan.blocks).find(item => item.id === id) : undefined;
  const task = block && taskForPlannerBlock(tasks, block);
  const [form, setForm] = useState(() => formOf(target, task, modes));
  const saved = useRef(form);
  const gone = useRef(false);
  const googleStatus = useGoogleSyncStatus();

  const { title, kind, date, allDay, start, end, modeId, color } = form;
  const isTask = kind === 'task';
  const mode = modes.find(item => item.id === modeId);
  // A finished block is history: keep the length it ran for.
  const timingOf = (value: Form) => (block?.status === 'completed' ? timingFromBlock(block) : undefined) ?? (task ? taskTiming(task, modes) : value.timing);
  const taskEndOf = (value: Form) => hhmmToMinutes(value.start) + (block?.cycleIndex != null ? timingOf(value).work : timingWall(timingOf(value)));
  const overflows = (value: Form) => value.kind === 'task' && !value.allDay && taskEndOf(value) > LAST_MINUTE;
  const endsEarly = (value: Form) => value.kind !== 'task' && endsTooEarly({ startTime: value.start, endTime: value.end, allDay: value.allDay },
    block && blockKindOf(block) !== 'task' ? block : undefined);
  const overflow = overflows(form);
  const tooEarly = endsEarly(form);

  // An event is exactly its start and end. A task block starts where it is
  // placed and gets its length from the task, so plan and timer always agree.
  const build = (value: Form): ScheduleBlock | undefined => {
    const forTask = value.kind === 'task';
    const chosen = modes.find(item => item.id === value.modeId);
    const name = value.title.trim();
    const next: ScheduleBlock = {
      ...block,
      id: block?.id ?? newId(),
      date: value.date,
      startTime: value.allDay ? '00:00' : value.start,
      endTime: value.allDay ? '23:59' : value.end,
      allDay: value.allDay || undefined,
      status: block?.status ?? 'approved',
      kind: value.kind,
      modeId: forTask ? value.modeId : '',
      modeName: (forTask && task && taskBlockName(name || task.title, block ?? {})) || name || block?.modeName || (forTask && chosen?.name) || SCHEDULE_BLOCK_KIND_LABELS[value.kind],
      modeIcon: forTask ? chosen?.icon ?? '' : '',
      modeColor: forTask ? chosen?.color ?? '' : value.color,
      workDuration: 0, breakDuration: 0, cycles: 1,
      // A template's rest block keeps its timer off while its mode stays the same.
      // Without a mode, or for a whole day, there is no timer.
      timerEnabled: !forTask || value.allDay || !chosen ? false : block?.modeId && !block.allDay ? block.timerEnabled : undefined,
    };
    if (block && (!!block.allDay !== value.allDay || (value.allDay && block.date !== value.date))) {
      next.googleStart = undefined;
      next.googleEnd = undefined;
    }
    return forTask ? fitBlockToTiming(next, timingOf(value)) : next;
  };

  const save = (next: ScheduleBlock, value: Form, undoKey?: string) => {
    const blocks = plans[next.date]?.blocks ?? [];
    const destination = value.kind === 'task' && !block?.taskId ? defaultGoogleTaskDestination(googleStatus.tasks) : undefined;
    persistBlocksForDate(next.date, block?.date === next.date ? blocks.map(item => item.id === next.id ? next : item) : [...blocks, next], {
      googleTask: destination && { blockId: next.id, destination },
      newTaskTiming: value.kind === 'task' && !value.allDay ? { blockId: next.id, timing: timingOf(value) } : undefined,
      editedBlock: block,
      expectedTask: task,
      movedFrom: block && block.date !== next.date ? { date: block.date, blockId: next.id } : undefined,
      undoKey,
    });
  };

  /** Save what differs from the last save, and nothing else. */
  const commit = (value: Form) => {
    if (!block || gone.current) return;
    const before = saved.current;
    // A time that cannot be keeps the one before it.
    const next = { ...value, title: value.title.trim() ? value.title : before.title,
      ...(overflows(value) || endsEarly(value) ? { start: before.start, end: before.end, allDay: before.allDay } : {}) };
    const changed = (Object.keys(next) as (keyof Form)[]).filter(key => next[key] !== before[key]);
    const [from, to] = [build(before) ?? block, build(next)];
    if (!changed.length || !to) return;
    saved.current = next;
    const patch = Object.fromEntries((Object.keys(to) as (keyof ScheduleBlock)[]).filter(key => !Object.is(to[key], from[key])).map(key => [key, to[key]]));
    if (Object.keys(patch).length) save({ ...block, ...patch }, next, `${block.id}:${changed.join()}`);
  };
  const change = (patch: Partial<Form>) => {
    const next = { ...form, ...patch };
    setForm(next);
    // Turning a task into an event drops its task, so that waits until the card closes.
    if (next.kind === saved.current.kind && !('title' in patch)) commit(next);
  };
  const flush = useEffectEvent(() => commit(form));
  const flushTitle = useEffectEvent(() => { if (form.kind === saved.current.kind) commit(form); });
  useEffect(() => {
    const timer = window.setTimeout(() => flushTitle(), REST_MS);
    return () => window.clearTimeout(timer);
  }, [title]);
  useEffect(() => () => flush(), []);
  // Undo or a sync can take it away while it is open.
  const missing = !!id && !block;
  const close = useEffectEvent(() => onClose());
  useEffect(() => { if (missing) close(); }, [missing]);

  const showDraft = useEffectEvent(() => onDraft?.(id || allDay ? null : {
    date, start: hhmmToMinutes(start), end: isTask ? Math.min(24 * 60, taskEndOf(form)) : hhmmToMinutes(end),
    title: title.trim() || (isTask ? tr("New task") : kind === 'event' ? tr("New event") : tr("Reminder")), color: isTask ? mode?.color ?? '' : color,
  }));
  useEffect(() => showDraft(), [form]);
  const clearDraft = useEffectEvent(() => onDraft?.(null));
  useEffect(() => () => clearDraft(), []);

  const changeKind = (next: ScheduleBlockKind) => {
    if (next === kind) return;
    const patch: Partial<Form> = { kind: next };
    // Carry the length across: an event types its end, a task its minutes.
    if (isTask) patch.end = minutesToHHMM(Math.min(LAST_MINUTE, taskEndOf(form)));
    else if (next === 'task') {
      const length = hhmmToMinutes(end) - hhmmToMinutes(start);
      if (length > 0) patch.timing = { ...form.timing, work: length, cycles: 1 };
    }
    if (next === 'reminder') patch.allDay = false;
    change(patch);
  };
  const changeStart = (value: string) => {
    if (!value) return;
    const length = hhmmToMinutes(end) - hhmmToMinutes(start);
    change({ start: value, ...(length > 0 ? { end: minutesToHHMM(Math.min(LAST_MINUTE, hhmmToMinutes(value) + length)) } : {}) });
  };
  const [typedDate, setTypedDate] = useState<string | null>(null);
  const changeDate = (value: string) => {
    setTypedDate(value);
    // While a year is being typed it passes through years like 0002.
    if (value >= '2000') change({ date: value });
  };

  /** Everything is saved already, so an existing one only closes. Empty time that was never named was only looked at. */
  const finish = (add: boolean): boolean => {
    if (!id && (add || title.trim())) {
      const next = overflow || tooEarly ? undefined : build(form);
      if (!next) return false;
      save(next, form);
    }
    onClose();
    return true;
  };
  const remove = () => {
    if (!block || !removeBlock(block, plans, persistBlocksForDate)) return;
    gone.current = true;
    onClose();
  };

  return (
    <Card label={id ? tr("Edit day plan item") : tr("Add to day plan")} anchor={anchor} onCancel={onClose} onLeave={() => finish(false)} onSubmit={() => finish(true)}>
      <input className="control-card-title" type="text" aria-label={tr("Title")} placeholder={isTask ? tr("New task") : kind === 'event' ? tr("New event") : tr("Reminder")}
        value={title} onChange={event => change({ title: event.target.value })} data-dialog-initial-focus />
      <div className="control-card-kind" role="group" aria-label={tr("Type")}>
        {SCHEDULE_BLOCK_KIND_ORDER.map(item => (
          <button key={item} type="button" aria-pressed={kind === item} onClick={() => changeKind(item)} title={{
            task: tr("Appears in Tasks; runs the Control timer and blocking when a mode is chosen."),
            event: tr("Calendar only — no task, no timer, no notification."),
            reminder: tr("Calendar only, with a notification at its time."),
          }[item]}>{SCHEDULE_BLOCK_KIND_LABELS[item]}</button>
        ))}
      </div>
      {isTask ? <CardRow label={tr("Mode")}><ModeSelect modes={modes} folders={modeFolders} value={modeId} onChange={value => change({ modeId: value })} /></CardRow> : (
        <div className="control-card-colors" role="group" aria-label={tr("Color")}>
          {[{ name: tr("Default color"), value: '' }, ...eventColors()].map(item => (
            <button key={item.value} type="button" aria-label={item.name} aria-pressed={color === item.value} title={item.name}
              onClick={() => change({ color: item.value })} className="color-swatch" style={{ backgroundColor: item.value || 'var(--control-accent)' }} />
          ))}
        </div>
      )}
      <CardRow label={tr("Date")}><input type="date" value={typedDate ?? date} onBlur={() => setTypedDate(null)} onChange={event => changeDate(event.target.value)} /></CardRow>
      {!allDay && (
        <div className="control-card-row">
          <span>{tr("Time")}</span>
          <div className="control-card-times">
            <TimePicker label={tr("Start time")} value={start} onChange={event => changeStart(event.target.value)} />
            {isTask ? !overflow && <span className="pe-2 tabular-nums">– {formatTime12h(minutesToHHMM(taskEndOf(form)))}</span>
              : kind === 'event' && <><span aria-hidden="true">–</span><TimePicker label={tr("End time")} value={end} onChange={event => { if (event.target.value) change({ end: event.target.value }); }} /></>}
          </div>
        </div>
      )}
      {kind !== 'reminder' && block?.cycleIndex == null && (
        <CardRow label={tr("All day")}><input type="checkbox" checked={allDay} onChange={event => change({ allDay: event.target.checked })} /></CardRow>
      )}
      {isTask && !allDay && (task
        ? <p className="control-card-note">{tr("Change its time in Tasks.")}</p>
        : <div className="control-card-lengths"><TaskTimeFields compact value={form.timing} onChange={timing => change({ timing })} /></div>)}
      {overflow && <p role="alert" className="control-card-note">{tr("Doesn't fit before midnight. Choose an earlier start.")}</p>}
      {tooEarly && <p role="alert" className="control-card-note">{tr("The end must be after the start. Choose a later end time.")}</p>}
      <div className="control-card-actions">
        {id ? <button type="button" className="is-delete" onClick={remove}>{tr("Delete")}</button>
          : <button type="submit" className="is-done" disabled={overflow || tooEarly}>{tr("Add")}</button>}
      </div>
    </Card>
  );
}
