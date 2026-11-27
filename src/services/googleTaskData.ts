import type { ControlAppData, GoogleApplyMutations, TaskItem } from '../types';

export function deleteTasksFromData(data: ControlAppData, remove: (task: TaskItem) => boolean): ControlAppData {
  const removed = data.tasks.filter(remove);
  if (!removed.length) return data;
  const removedIds = new Set(removed.map(task => task.id));
  const deletions = removed.flatMap(task => {
    const link = task.googleTask;
    return link && (link.remoteId || link.createAttempted) ? [{ localId: task.id, link }] : [];
  });
  return {
    ...data,
    tasks: data.tasks.filter(task => !removedIds.has(task.id)),
    googleTaskDeletions: deletions.length ? [...(data.googleTaskDeletions ?? []), ...deletions] : data.googleTaskDeletions,
  };
}

/** Keep concurrent user edits for content changes and verify the snapshot before structural changes. */
export function applyGoogleTaskChanges(data: ControlAppData, mutations: GoogleApplyMutations): ControlAppData | null {
  const changes = mutations.taskChanges ?? [];
  const acknowledgements = mutations.acknowledgedTaskDeletions ?? [];
  if (!changes.length && !acknowledgements.length) return data;
  const tasks = new Map(data.tasks.map(task => [task.id, task]));
  for (const { localId, expected, task, mergeEdits } of changes) {
    const current = tasks.get(localId) ?? null;
    if (JSON.stringify(current) === JSON.stringify(expected)) {
      if (task) tasks.set(localId, task);
      else tasks.delete(localId);
      continue;
    }
    if (!mergeEdits || !task || !current || !expected ||
        JSON.stringify(current.googleTask) !== JSON.stringify(expected.googleTask)) return null;

    // The remote write may already have succeeded. Record its new baseline
    // while keeping edits made in Control after that request was dispatched.
    const keepLocalCompletion = current.completed !== expected.completed || current.completedAt !== expected.completedAt;
    tasks.set(localId, {
      ...current,
      title: current.title === expected.title ? task.title : current.title,
      description: current.description === expected.description ? task.description : current.description,
      scheduledDate: current.scheduledDate === expected.scheduledDate ? task.scheduledDate : current.scheduledDate,
      completed: keepLocalCompletion ? current.completed : task.completed,
      completedAt: keepLocalCompletion ? current.completedAt : task.completedAt,
      parentTaskId: current.parentTaskId === expected.parentTaskId ? task.parentTaskId : current.parentTaskId,
      googleTask: task.googleTask,
    });
  }
  const acknowledged = new Set(acknowledgements.map(deletion => JSON.stringify(deletion)));
  return {
    ...data,
    tasks: [...tasks.values()],
    googleTaskDeletions: data.googleTaskDeletions?.filter(deletion => !acknowledged.has(JSON.stringify(deletion))),
  };
}
