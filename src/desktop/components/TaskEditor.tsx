import { language, tr } from '../language';
import { formatDay } from '../services/formatDate';
import { useState } from 'react';
import { preserveDateSuffix, stripDateSuffix } from '../services/taskTitles';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import type { GoogleTaskSyncStatus, ModeFolder, StudyMode, TaskItem, TaskPriority } from '../types';
import { taskQueuePriority } from '../services/taskPriorityQueue';
import { taskTiming } from '../services/taskTiming';
import { formatTime12h } from '../services/calendarGrid';
import { Card, CardRow, type CardAnchor } from './Card';
import { ModeSelect } from './ModeSelect';
import { TaskTimeFields } from './TaskTimeFields';

interface TaskEditorProps {
  task: TaskItem;
  tasks: TaskItem[];
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  googleTasks?: GoogleTaskSyncStatus;
  anchor: CardAnchor;
  onSave(task: TaskItem, expected: TaskItem): boolean;
  onClose(): void;
}

/** One task on a small card. Clicking away keeps the changes, Escape drops them. */
export function TaskEditor({ task, tasks, modes, modeFolders, googleTasks, anchor, onSave, onClose }: TaskEditorProps) {
  const [title, setTitle] = useState(stripDateSuffix(task.title));
  const [priority, setPriority] = useState<TaskPriority>(taskQueuePriority(task));
  const [modeId, setModeId] = useState(task.modeId ?? '');
  const [description, setDescription] = useState(task.description ?? '');
  const [timing, setTiming] = useState(() => taskTiming(task, modes));
  const [planned, setPlanned] = useState(!!task.scheduledDate);
  const [target, setTarget] = useState(task.targetCount?.toString() ?? '');
  const [parentId, setParentId] = useState(task.parentTaskId ?? '');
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

  // Opening a task and closing it again must not count as a change.
  const form = JSON.stringify([title, priority, modeId, description, timing, planned, target, parentId]);
  const [opened] = useState(form);

  function save(): boolean {
    if (form !== opened) {
      const updated: TaskItem = {
        ...task,
        // A task cannot lose its name, so an emptied one keeps the old.
        title: title.trim() ? preserveDateSuffix(task.title, title.trim()) : task.title,
        description: description || undefined,
        priority,
        modeId: modeId || undefined,
        workMinutes: timing.work,
        breakMinutes: timing.rest,
        cycles: timing.cycles,
        scheduledDate: planned ? task.scheduledDate : undefined,
        scheduledTime: planned ? task.scheduledTime : undefined,
        targetCount: Number(target) > 0 ? Math.min(10_000, Math.round(Number(target))) : undefined,
        targetCountLabel: target ? task.targetCountLabel || 'questions' : task.targetCountLabel,
        googleTask: link,
        parentTaskId: canChooseParent ? parentId || undefined : task.parentTaskId,
      };
      if (!onSave(updated, task)) return false;
    }
    onClose();
    return true;
  }

  return (
    <Card label={tr("Edit task")} anchor={anchor} onCancel={onClose} onLeave={save} onSubmit={save}>
      <input className="control-card-title" aria-label={tr("Title")} value={title} onChange={event => setTitle(event.target.value)} data-dialog-initial-focus />
      <textarea className="control-card-notes" aria-label={tr("Description")} placeholder={tr("Add a note")} rows={1} value={description} onChange={event => setDescription(event.target.value)} />
      <CardRow label={tr("Priority")}>
        <select value={priority} onChange={event => setPriority(event.target.value as TaskPriority)}>
          <option value="high">{tr("High")}</option>
          <option value="medium">{tr("Medium")}</option>
          <option value="low">{tr("Low")}</option>
        </select>
      </CardRow>
      <CardRow label={tr("Mode")}><ModeSelect modes={modes} folders={modeFolders} value={modeId} onChange={setModeId} /></CardRow>
      <div className="control-card-lengths"><TaskTimeFields compact value={timing} onChange={setTiming} /></div>
      {planned && task.scheduledDate && (
        <div className="control-card-row">
          <span>{formatDay(task.scheduledDate)}{task.scheduledTime ? `${language === 'ru' ? ', ' : ' at '}${formatTime12h(task.scheduledTime)}` : ''}</span>
          <button className="control-quiet-button" type="button" onClick={() => setPlanned(false)}>{tr("Clear date")}</button>
        </div>
      )}
      <CardRow label={tr("Question target")}>
        <input type="number" min="1" max="10000" placeholder="–" value={target} onChange={event => setTarget(event.target.value)} />
      </CardRow>
      {canChooseParent && (parents.length > 0 || parentId) && (
        <CardRow label={tr("Parent task")}>
          <select value={parentId} onChange={event => setParentId(event.target.value)}>
            <option value="">{tr("Top-level task")}</option>
            {parentId && !parents.some(parent => parent.id === parentId) && <option value={parentId}>{tr("Current parent")}</option>}
            {parents.map(parent => <option key={parent.id} value={parent.id}>{parent.title || tr("Untitled task")}</option>)}
          </select>
        </CardRow>
      )}
      {link && (
        <p className="control-card-note">
          {googleTasks?.accountId === link.accountId
            ? googleTasks.lists.find(list => list.id === link.listId)?.title || 'Google Tasks'
            : tr("Linked to another Google account")}. {tr("Google Tasks syncs the date. The time stays in Control.")}
        </p>
      )}
      <div className="control-card-actions"><button type="submit" className="is-done">{tr("Done")}</button></div>
    </Card>
  );
}
