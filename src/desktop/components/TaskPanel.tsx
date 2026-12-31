import { language, tr } from '../language';
import { useEffect, useEffectEvent, useState } from 'react';
import { CalendarClock, Check, Play, RotateCcw, Trash2, X } from 'lucide-react';
import type { GoogleTaskSyncStatus, ModeFolder, StudyMode, TaskItem, TaskPriority } from '../types';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import { formatTime12h, hhmmToMinutes, minutesToHHMM } from '../services/calendarGrid';
import { startReviewing } from '../services/reviews';
import { taskQueuePriority } from '../services/taskPriorityQueue';
import { preserveDateSuffix, stripDateSuffix } from '../services/taskTitles';
import { taskTiming, timingWall } from '../services/taskTiming';
import { Card, CardRow, type CardAnchor } from './Card';
import { ModeSelect } from './ModeSelect';
import { TaskTimeFields } from './TaskTimeFields';
import { TimePicker } from './TimePicker';

/** What can be done with one task, from its row, its details or a right-click. */
export interface TaskActions {
  /** Changes with the same key count as one step when they follow each other quickly. */
  onEditTask: (taskId: string, patch: Partial<TaskItem>, key?: string) => boolean;
  onScheduleTask: (taskId: string, date: string, time?: string) => void;
  /** The first free time on that day. False when there is none. */
  onFindTime: (taskId: string, date: string) => boolean;
  onTakeOffCalendar: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onStartControlWithTask: (task: TaskItem) => void;
}

interface TaskDetailsProps extends TaskActions {
  task: TaskItem;
  tasks: TaskItem[];
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  googleTasks?: GoogleTaskSyncStatus;
  today: string;
  starting?: boolean;
  onToggle: (task: TaskItem, button: HTMLButtonElement) => void;
  onClose: () => void;
}

/** Typing is saved once it rests this long, and always when the field is left. */
const REST_MS = 450;

/** Text that saves itself. Shows what is saved unless something is being typed. */
function useAutosave(saved: string, save: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const flush = useEffectEvent(() => {
    if (draft === null) return;
    if (draft !== saved) save(draft);
    setDraft(null);
  });
  useEffect(() => {
    if (draft === null) return;
    const timer = window.setTimeout(() => flush(), REST_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);
  useEffect(() => () => flush(), []);
  return { value: draft ?? saved, onChange: setDraft, drop: () => setDraft(null) };
}

function TaskFields({ task, tasks, modes, modeFolders, googleTasks, today, starting, onToggle, onClose, ...actions }: TaskDetailsProps) {
  const [accountAtOpen] = useState(googleTasks?.accountId);
  const googleAccount = googleTasks?.accountId === accountAtOpen ? accountAtOpen : undefined;
  const active = !!googleAccount && googleTasks?.enabled && googleTasks.authorized;
  const link = task.googleTask ?? (!task.spazioProjectId && googleAccount ? defaultGoogleTaskDestination(googleTasks) : undefined);
  const linkedAccount = link?.accountId ?? googleAccount;
  const canChooseParent = !!link?.listId && link.accountId === googleAccount && !!active &&
    !!googleTasks?.selectedListIds.includes(link.listId);
  const parents = canChooseParent ? tasks.filter(item => item.id !== task.id && !item.parentTaskId &&
    item.googleTask?.accountId === linkedAccount && item.googleTask?.listId === link.listId) : [];

  const edit = (patch: Partial<TaskItem>) => actions.onEditTask(task.id, link && !task.googleTask ? { googleTask: link, ...patch } : patch, `${task.id}:${Object.keys(patch).join()}`);
  // A task cannot lose its name, so an emptied one keeps the old.
  const title = useAutosave(stripDateSuffix(task.title), text => { if (text.trim()) edit({ title: preserveDateSuffix(task.title, text.trim()) }); });
  const notes = useAutosave(task.description ?? '', text => { edit({ description: text || undefined }); });
  const [noRoom, setNoRoom] = useState(false);
  const [typedDay, setTypedDay] = useState<string | null>(null);

  const timing = taskTiming(task, modes);
  const end = task.scheduledTime ? hhmmToMinutes(task.scheduledTime) + timingWall(timing) : 0;
  const cyclesDone = Math.min(task.cyclesCompleted ?? 0, timing.cycles);
  const day = task.scheduledDate && task.scheduledDate > today ? task.scheduledDate : today;

  return <>
    <textarea className="control-card-title" rows={1} aria-label={tr("Title")} value={title.value} data-dialog-initial-focus
      onChange={event => title.onChange(event.target.value.replace(/\n/g, ' '))}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onClose(); } }} />
    <textarea className="control-card-notes" aria-label={tr("Description")} placeholder={tr("Add a note")} rows={1} value={notes.value} onChange={event => notes.onChange(event.target.value)} />
    <div className="task-panel-main">
      {!task.completed && <button type="button" className="task-primary-button" disabled={starting} onClick={() => actions.onStartControlWithTask(task)}><Play size={13} fill="currentColor" aria-hidden="true" />{tr("Start focus")}</button>}
      <button type="button" className="control-quiet-button" onClick={event => onToggle(task, event.currentTarget)}>
        {task.completed ? <RotateCcw size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}{task.completed ? tr("Not done") : tr("Mark done")}
      </button>
    </div>
    <div className="control-card-row">
      <span>{tr("Priority")}</span>
      <div className="task-panel-priority" role="group" aria-label={tr("Priority")}>
        {([['high', tr("High")], ['medium', tr("Medium")], ['low', tr("Low")]] as [TaskPriority, string][]).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={taskQueuePriority(task) === value} onClick={() => edit({ priority: value })}>{label}</button>
        ))}
      </div>
    </div>
    <CardRow label={tr("Mode")}><ModeSelect modes={modes} folders={modeFolders} value={task.modeId ?? ''} onChange={modeId => edit({ modeId: modeId || undefined })} /></CardRow>
    <div className="control-card-lengths">
      <TaskTimeFields compact value={timing} onChange={next => edit({ workMinutes: next.work, breakMinutes: next.rest, cycles: next.cycles })} />
      {(cyclesDone > 0 || !!task.controlMinutes) && <p className="control-card-note">
        {[cyclesDone > 0 && timing.cycles > 1 && (language === 'ru' ? `${cyclesDone} из ${timing.cycles} блоков готово` : `${cyclesDone} of ${timing.cycles} cycles done`),
          !!task.controlMinutes && (language === 'ru' ? `${task.controlMinutes} мин в фокусе` : `${task.controlMinutes} min focused`)].filter(Boolean).join(' · ')}
      </p>}
    </div>
    {!task.completed && <>
      <CardRow label={tr("Day")}>
        <input type="date" value={typedDay ?? task.scheduledDate ?? ''} onBlur={() => setTypedDay(null)} onChange={event => {
          const next = event.target.value;
          setNoRoom(false);
          setTypedDay(next);
          // While a year is being typed it passes through years like 0002.
          if (next >= '2000') actions.onScheduleTask(task.id, next, task.scheduledTime);
          else if (!next && task.scheduledDate) actions.onTakeOffCalendar(task.id);
        }} />
      </CardRow>
      <div className="control-card-row">
        <span>{tr("Time")}</span>
        {task.scheduledTime ? <div className="control-card-times">
          <TimePicker label={tr("Start time")} value={task.scheduledTime} onChange={event => { if (event.target.value) actions.onScheduleTask(task.id, task.scheduledDate ?? today, event.target.value); }} />
          <span className="pe-2 tabular-nums">– {formatTime12h(minutesToHHMM(Math.min(end, 24 * 60 - 1)))}</span>
        </div> : <button type="button" className="control-quiet-button" onClick={() => setNoRoom(!actions.onFindTime(task.id, day))}><CalendarClock size={14} aria-hidden="true" />{tr("Find a time")}</button>}
      </div>
      {noRoom && <p role="alert" className="control-card-note">{tr("No free time left that day.")}</p>}
      {task.scheduledDate && <button type="button" className="task-panel-link" onClick={() => actions.onTakeOffCalendar(task.id)}>{tr("Take off the calendar")}</button>}
    </>}
    <CardRow label={tr("Question target")}>
      <input key={task.targetCount} type="number" min="1" max="10000" placeholder="–" defaultValue={task.targetCount ?? ''} onBlur={event => {
        const count = Number(event.target.value) > 0 ? Math.min(10_000, Math.round(Number(event.target.value))) : undefined;
        if (count !== task.targetCount) edit({ targetCount: count, targetCountLabel: count ? task.targetCountLabel || 'questions' : task.targetCountLabel });
      }} />
    </CardRow>
    <CardRow label={tr("Repeat as a review")}>
      <input type="checkbox" checked={!!task.review} onChange={event => edit({ review: event.target.checked ? startReviewing(task, today).review : undefined })} />
    </CardRow>
    {canChooseParent && (parents.length > 0 || task.parentTaskId) && (
      <CardRow label={tr("Parent task")}>
        <select value={task.parentTaskId ?? ''} onChange={event => edit({ parentTaskId: event.target.value || undefined })}>
          <option value="">{tr("Top-level task")}</option>
          {task.parentTaskId && !parents.some(parent => parent.id === task.parentTaskId) && <option value={task.parentTaskId}>{tr("Current parent")}</option>}
          {parents.map(parent => <option key={parent.id} value={parent.id}>{parent.title || tr("Untitled task")}</option>)}
        </select>
      </CardRow>
    )}
    {task.googleTask && (
      <p className="control-card-note">
        {googleTasks?.accountId === task.googleTask.accountId
          ? googleTasks.lists.find(list => list.id === task.googleTask?.listId)?.title || 'Google Tasks'
          : tr("Linked to another Google account")}. {tr("Google Tasks syncs the date. The time stays in Control.")}
      </p>
    )}
    <div className="control-card-actions">
      {task.spazioProjectId && <button type="button" onClick={() => {
        if (confirm(language === 'ru' ? `Отвязать «${task.title}» от проекта Spazio?` : `Remove “${task.title}” from its Spazio project?`)) edit({ spazioProjectId: undefined });
      }}>{tr("Remove Spazio link")}</button>}
      <button type="button" className="is-delete" onClick={() => { title.drop(); notes.drop(); actions.onDeleteTask(task.id); }}><Trash2 size={14} aria-hidden="true" />{tr("Delete")}</button>
    </div>
  </>;
}

/** One task at the side of the list. Everything saves as it changes. */
export function TaskPanel(props: TaskDetailsProps) {
  return (
    <section className="task-panel control-fields" aria-label={tr("Task")} onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); props.onClose(); }
    }}>
      <button type="button" className="control-icon-button task-panel-close" aria-label={tr("Close")} onClick={props.onClose}><X size={16} aria-hidden="true" /></button>
      <TaskFields {...props} />
    </section>
  );
}

/** The same details on a small card, next to the task's place in the day. */
export function TaskCard({ anchor, ...props }: TaskDetailsProps & { anchor: CardAnchor }) {
  return (
    <Card label={tr("Task")} anchor={anchor} onCancel={props.onClose} onLeave={() => { props.onClose(); return true; }} onSubmit={props.onClose}>
      <TaskFields {...props} />
    </Card>
  );
}
