import { modeLabel, tr } from '../language';
import { formatDay } from '../services/formatDate';
import { useState, type FormEvent } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { preserveDateSuffix, stripDateSuffix } from '../services/taskTitles';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import type { GoogleTaskSyncStatus, StudyMode, TaskItem, TaskPriority, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { taskQueuePriority } from '../services/taskPriorityQueue';
import { taskTiming } from '../services/taskTiming';
import { formatTime12h } from '../services/calendarGrid';
import { TaskTimeFields } from './TaskTimeFields';

interface TaskEditorProps {
  task: TaskItem;
  tasks: TaskItem[];
  modes: StudyMode[];
  googleTasks?: GoogleTaskSyncStatus;
  theme: ThemeId;
  onSave(task: TaskItem, expected: TaskItem): boolean;
  onClose(): void;
}

export function TaskEditor({ task, tasks, modes, googleTasks, theme, onSave, onClose }: TaskEditorProps) {
  const [title, setTitle] = useState(stripDateSuffix(task.title));
  const [priority, setPriority] = useState<TaskPriority>(taskQueuePriority(task));
  const [modeId, setModeId] = useState(task.modeId ?? '');
  const [description, setDescription] = useState(task.description ?? '');
  const [timing, setTiming] = useState(() => taskTiming(task, modes));
  const [planned, setPlanned] = useState(!!task.scheduledDate);
  const [target, setTarget] = useState(task.targetCount?.toString() ?? '');
  const [parentId, setParentId] = useState(task.parentTaskId ?? '');
  const dialogRef = useModalFocus(true);
  const colors = THEMES[theme];
  const [accountAtOpen] = useState(googleTasks?.accountId);
  const googleAccount = googleTasks?.accountId === accountAtOpen ? accountAtOpen : undefined;
  const active = !!googleAccount && googleTasks?.enabled && googleTasks.authorized;
  const selectedLists = active ? googleTasks.lists.filter(list => googleTasks.selectedListIds.includes(list.id)) : [];
  const link = task.googleTask ?? (!task.spazioProjectId && googleAccount ? defaultGoogleTaskDestination(googleTasks) : undefined);
  const listId = link?.listId ?? '';
  const linkedAccount = link?.accountId ?? googleAccount;
  const canChooseParent = !!listId && !!linkedAccount && (
    !link || (link.accountId === googleAccount && active && selectedLists.some(list => list.id === listId))
  );

  const parents = canChooseParent ? tasks.filter(item => item.id !== task.id && !item.parentTaskId &&
    item.googleTask?.accountId === linkedAccount && item.googleTask?.listId === listId) : [];

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const updated: TaskItem = {
      ...task,
      title: preserveDateSuffix(task.title, title.trim()),
      description: description || undefined,
      priority,
      modeId: modeId || undefined,
      workMinutes: timing.work,
      breakMinutes: timing.rest,
      cycles: timing.cycles,
      scheduledDate: planned ? task.scheduledDate : undefined,
      scheduledTime: planned ? task.scheduledTime : undefined,
      targetCount: target ? Number(target) : undefined,
      targetCountLabel: target ? task.targetCountLabel || 'questions' : task.targetCountLabel,
      googleTask: link,
      parentTaskId: canChooseParent ? parentId || undefined : task.parentTaskId,
    };
    if (onSave(updated, task)) onClose();
  }

  const input = 'liquid-glass-input ui-radius-control w-full border px-2.5 py-1.5';
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={tr("Edit task")} tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
        }}
        className="ui-radius-panel w-full max-w-lg max-h-full overflow-y-auto border p-5 shadow-2xl"
        style={{ backgroundColor: colors.isDark ? '#0f111c' : '#ffffff', borderColor: colors.border, color: colors.textPrimary }}>
        <form onSubmit={submit} className="space-y-3 text-sm">
          <h2 className="font-semibold">{tr("Edit task")}</h2>
          <label className="block">
            {tr("Title")}
            <input className={input} value={title} onChange={event => setTitle(event.target.value)} required data-dialog-initial-focus />
          </label>
          <label className="block">
            {tr("Priority")}
            <select className={input} value={priority} onChange={event => setPriority(event.target.value as TaskPriority)}>
              <option value="high">{tr("High — Important work that needs attention")}</option>
              <option value="medium">{tr("Medium — Important, but not urgent")}</option>
              <option value="low">{tr("Low — Work that can wait")}</option>
            </select>
          </label>
          <label className="block">
            {tr("Mode")}
            <select className={input} value={modeId} onChange={event => setModeId(event.target.value)}>
              <option value="">{tr("No Mode")}</option>
              {modeId && !modes.some(mode => mode.id === modeId) && <option value={modeId}>{tr("Unavailable mode")}</option>}
              {modes.map(mode => <option key={mode.id} value={mode.id}>{modeLabel(mode)}</option>)}
            </select>
          </label>
          <label className="block">
            {tr("Description")}
            <textarea className={input} value={description} onChange={event => setDescription(event.target.value)} rows={3} />
          </label>
          <div>
            {tr("How long it takes")}
            <TaskTimeFields value={timing} onChange={setTiming} />
          </div>
          <div className="flex items-center justify-between gap-3 text-xs" style={{ color: colors.textSecondary }}>
            <span>
              {planned && task.scheduledDate
                ? `Planned for ${formatDay(task.scheduledDate)}${task.scheduledTime ? ` at ${formatTime12h(task.scheduledTime)}` : ''}. Move it in the Planner.`
                : tr("Not planned. Choose a day and time in the Planner.")}
            </span>
            {planned && <button className="control-quiet-button shrink-0" type="button" onClick={() => setPlanned(false)}>{tr("Clear date")}</button>}
          </div>
          <label className="block">
            {tr("Question target")}
            <input className={input} type="number" min="1" max="10000" value={target} onChange={event => setTarget(event.target.value)} />
          </label>
          {link && (
            <p className="text-xs" style={{ color: colors.textSecondary }}>
              {googleTasks?.accountId === link.accountId
                ? googleTasks.lists.find(list => list.id === link.listId)?.title || 'Google Tasks'
                : tr("Linked to another Google account")}
            </p>
          )}
          {canChooseParent && (parents.length > 0 || parentId) && (
            <label className="block">
              {tr("Parent task")}
              <select className={input} value={parentId} onChange={event => setParentId(event.target.value)}>
                <option value="">{tr("Top-level task")}</option>
                {parentId && !parents.some(parent => parent.id === parentId) && <option value={parentId}>{tr("Current parent")}</option>}
                {parents.map(parent => <option key={parent.id} value={parent.id}>{parent.title || tr("Untitled task")}</option>)}
              </select>
            </label>
          )}
          {!!listId && <p className="text-xs" style={{ color: colors.textSecondary }}>{tr("Google Tasks syncs the date. The time stays in Control.")}</p>}
          <div className="flex justify-end gap-2">
            <button className="control-quiet-button" type="button" onClick={onClose}>{tr("Cancel")}</button>
            <button className="control-quiet-button" type="submit">{tr("Save task")}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
