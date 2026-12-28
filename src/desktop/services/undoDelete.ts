import type { ControlAppData, Note, ScheduleBlock, TaskItem } from '../types';

const freshId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Bring back a deleted task and its Planner blocks into the latest data.
 * `before` and `after` are the workspace around the deletion.
 *
 * Google may already be deleting its copy, and a restored item sharing that
 * identity could be removed again. So anything queued for deletion there comes
 * back as a new item, and the queued deletion finishes undisturbed.
 */
export function restoreTask(data: ControlAppData, before: ControlAppData, after: ControlAppData, taskId: string):
  { data: ControlAppData; taskId: string } {
  const task = before.tasks.find(item => item.id === taskId);
  if (!task || data.tasks.some(item => item.id === taskId)) return { data, taskId };
  const queuedTask = after.googleTaskDeletions?.some(entry => entry.localId === taskId);
  const queuedBlocks = new Set(after.googleTaskCalendarDeletions?.map(entry => entry.blockId));
  const id = queuedTask ? freshId('task') : taskId;

  let sourceId = task.sourceId;
  const plans = { ...data.plans };
  for (const [date, plan] of Object.entries(before.plans)) {
    const kept = new Set(after.plans[date]?.blocks.map(block => block.id));
    const lost = plan.blocks.filter(block => !kept.has(block.id));
    if (!lost.length) continue;
    const blocks = lost.map((block): ScheduleBlock => {
      const next = block.taskId === taskId ? { ...block, taskId: id } : { ...block };
      if (!queuedBlocks.has(block.id)) return next;
      next.id = freshId('block');
      if (sourceId === block.id) sourceId = next.id;
      delete next.googleCalendarEventId;
      delete next.googleCalendarSyncedAt;
      delete next.googleCalendarId;
      delete next.googleEventETag;
      delete next.googleStart;
      delete next.googleEnd;
      return next;
    });
    const target = plans[date] ?? { ...plan, blocks: [] };
    const present = new Set(target.blocks.map(block => block.id));
    plans[date] = { ...target, blocks: [...target.blocks, ...blocks.filter(block => !present.has(block.id))], updatedAt: new Date().toISOString() };
  }

  const restored: TaskItem = { ...task, id, ...(sourceId ? { sourceId } : {}) };
  if (queuedTask && task.googleTask) restored.googleTask = { accountId: task.googleTask.accountId, listId: task.googleTask.listId };
  const tasks = [...data.tasks];
  tasks.splice(Math.min(before.tasks.indexOf(task), tasks.length), 0, restored);
  if (id === taskId) {
    const next = { ...data, tasks, plans };
    if (data.obsidianNoteArchive) next.obsidianNoteArchive = data.obsidianNoteArchive.filter(entry => entry !== taskId);
    return { data: next, taskId };
  }

  const rename = <T>(record: Record<string, T> | undefined) => record && Object.hasOwn(record, taskId)
    ? Object.fromEntries(Object.entries(record).map(([key, value]) => [key === taskId ? id : key, value])) : record;
  return {
    taskId: id,
    data: {
      ...data, plans,
      tasks: tasks.map(item => item.parentTaskId === taskId ? { ...item, parentTaskId: id } : item),
      sessions: data.sessions.map(session => session.taskIds?.includes(taskId) ? {
        ...session, taskIds: session.taskIds.map(item => item === taskId ? id : item),
        ...(session.taskMinutes ? { taskMinutes: rename(session.taskMinutes) } : {}),
        ...(session.extraCycles ? { extraCycles: rename(session.extraCycles) } : {}),
      } : session),
    },
  };
}

export function restoreNote(data: ControlAppData, before: Note[], noteId: string): ControlAppData {
  const note = before.find(item => item.id === noteId);
  const notes = [...(data.notes ?? [])];
  if (!note || notes.some(item => item.id === noteId)) return data;
  notes.splice(Math.min(before.indexOf(note), notes.length), 0, note);
  return { ...data, notes };
}
