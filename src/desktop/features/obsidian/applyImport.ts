import type { ControlAppData, TaskItem, TasksMdReadResult } from '../../types';
import { deleteTasksFromData, saveTaskWithPlannerLink } from '../../services/googleTaskData';
import { mergeImportedTasks, taskIdFromFileName } from '../../services/obsidian';

/** Bring what changed in the notes into the workspace, the same way as a change made in Control. */
export function applyImport(data: ControlAppData, read: TasksMdReadResult, expectedIds: string[], calendarAccountId?: string):
  { data: ControlAppData; needsIdBackfill: boolean; removed: TaskItem[] } {
  // The note of a deleted task may wait for its move, for example after a restart.
  const deleted = new Set(data.obsidianNoteArchive ?? []);
  const files = read.tasks.filter(file => !deleted.has(file.id || taskIdFromFileName(file.fileName)));
  const merged = mergeImportedTasks(data.tasks, files, expectedIds, data.modes, !read.incomplete);
  if (!merged.changed) return { data, needsIdBackfill: false, removed: [] };

  const before = new Map(data.tasks.map(task => [task.id, task]));
  const removedIds = new Set(merged.removedIds);
  const added = merged.tasks.filter(task => !before.has(task.id));
  let next = added.length ? { ...data, tasks: [...data.tasks, ...added] } : data;
  for (const task of merged.tasks) {
    const old = before.get(task.id);
    if (!old || JSON.stringify(old) === JSON.stringify(task)) continue;
    const saved = saveTaskWithPlannerLink(next, task, calendarAccountId);
    // A mode whose longer time does not fit the planned block is refused. The rest still counts.
    next = saved !== next ? saved : saveTaskWithPlannerLink(next, { ...task, modeId: old.modeId }, calendarAccountId);
  }
  if (removedIds.size) next = deleteTasksFromData(next, task => removedIds.has(task.id), { calendarAccountId });
  return { data: next, needsIdBackfill: merged.needsIdBackfill, removed: data.tasks.filter(task => removedIds.has(task.id)) };
}
