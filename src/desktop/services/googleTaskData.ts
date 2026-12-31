import { tr } from '../language';
import { isGoogleTask } from './googleDataScope';
import type { ControlAppData, GoogleApplyMutations, GoogleTaskLink, GoogleTaskSyncStatus, ScheduleBlock, TaskItem } from '../types';
import { blockMirrorsTask } from './scheduleBlockKind';
import { hhmmToMinutes, minutesToHHMM, toLocalDateStr } from './calendarGrid';
import { fitBlockToTiming, taskBlockName, taskTiming } from './taskTiming';
import { stripDateSuffix } from './taskTitles';

export type TaskDestination = Pick<GoogleTaskLink, 'accountId' | 'listId'>;


export function selectedGoogleTaskLists(status?: GoogleTaskSyncStatus) {
  return status?.authorized && status.enabled
    ? status.lists.filter(list => status.selectedListIds.includes(list.id))
    : [];
}

export function defaultGoogleTaskDestination(status?: GoogleTaskSyncStatus): TaskDestination | undefined {
  const [list] = selectedGoogleTaskLists(status);
  return status && list ? { accountId: status.accountId, listId: list.id } : undefined;
}

export function taskDestinationForList(status: GoogleTaskSyncStatus | undefined, destination?: TaskDestination): TaskDestination | undefined {
  if (!status || !destination || destination.accountId !== status.accountId) return undefined;
  return selectedGoogleTaskLists(status).some(list => list.id === destination.listId) ? destination : undefined;
}

function plannerPlacement(data: ControlAppData, task: TaskItem): ScheduleBlock | undefined {
  return Object.values(data.plans).flatMap(plan => plan.blocks).find(block => {
    if (!blockMirrorsTask(block) || block.status === 'completed') return false;
    if (task.source === 'calendar') return block.id === task.sourceId;
    return block.taskId === task.id && task.scheduledDate === block.date &&
      task.scheduledTime === (block.allDay ? undefined : block.startTime);
  });
}

function placementDuration(block: ScheduleBlock): number {
  const length = hhmmToMinutes(block.endTime) - hhmmToMinutes(block.startTime);
  return length > 0 && length < 1439 ? length : block.workDuration || 25;
}

/** Undefined when nothing changes; otherwise the plans with the task's upcoming blocks brought in line. */
function followTask(data: ControlAppData, before: TaskItem, after: TaskItem, today = toLocalDateStr(new Date())) {
  const old = taskTiming(before, data.modes);
  const timing = taskTiming(after, data.modes);
  const resized = old.work !== timing.work || old.rest !== timing.rest || old.cycles !== timing.cycles;
  const renamed = stripDateSuffix(before.title) !== stripDateSuffix(after.title);
  const modeChanged = (before.modeId ?? '') !== (after.modeId ?? '');
  if (!resized && !renamed && !modeChanged) return undefined;
  const mode = data.modes.find(item => item.id === after.modeId);
  const updatedAt = new Date().toISOString();
  const plans = { ...data.plans };
  const removed: ScheduleBlock[] = [];
  let overflow = false;
  for (const [date, plan] of Object.entries(data.plans)) {
    if (date < today) continue;
    let changed = false;
    const blocks = plan.blocks.flatMap(block => {
      const owned = blockMirrorsTask(block) && (block.taskId ? block.taskId === after.id
        : after.source === 'calendar' && block.id === after.sourceId);
      if (!owned || block.status === 'completed') return [block];
      changed = true;
      if (block.cycleIndex != null && block.cycleIndex > timing.cycles) {
        removed.push(block);
        return [];
      }
      let next: ScheduleBlock = { ...block, updatedAt };
      if (block.taskId) next.taskTitle = after.title;
      if (block.cycleIndex != null) next.cyclesTotal = timing.cycles;
      if (renamed || (resized && block.cycleIndex != null)) next.modeName = taskBlockName(after.title, next);
      if (modeChanged) {
        next = {
          ...next, modeId: mode?.id ?? '', modeIcon: mode ? mode.icon || 'Shield' : '', modeColor: mode ? mode.color || '#38bdf8' : '',
          // A block without a mode has no timer. Choosing a mode turns it back on.
          timerEnabled: !mode ? false : block.modeId ? block.timerEnabled : undefined,
        };
      }
      if (!resized && !modeChanged) return [next];
      const fitted = fitBlockToTiming(next, timing);
      if (!fitted) overflow = true;
      return [fitted ?? next];
    });
    if (changed) plans[date] = { ...plan, blocks, updatedAt };
  }
  return { plans, removed, overflow };
}

/** Bring a saved task's upcoming blocks in line with its name, mode and time. */
export function syncTaskBlocks(data: ControlAppData, before: TaskItem, after: TaskItem, calendarAccountId?: string): ControlAppData {
  const synced = followTask(data, before, after);
  if (!synced) return data;
  return queueTaskCalendarDeletions({
    ...data, plans: synced.plans,
    tasks: synced.removed.length ? data.tasks.map(item => item.id === after.id
      ? synced.removed.reduce((current, block) => scheduleAfterRemoval(current, block, synced.plans), item) : item) : data.tasks,
  }, synced.removed, calendarAccountId);
}

/** When a task's planned block goes away, follow its next block or drop the old time. */
export function scheduleAfterRemoval(task: TaskItem, removed: ScheduleBlock, plans: ControlAppData['plans']): TaskItem {
  if (task.completed || removed.status === 'completed' || task.scheduledDate !== removed.date ||
      task.scheduledTime !== (removed.allDay ? undefined : removed.startTime)) return task;
  const next = Object.values(plans).flatMap(plan => plan.blocks)
    .filter(block => block.id !== removed.id && block.taskId === task.id && blockMirrorsTask(block) && block.status !== 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))[0];
  return {
    ...task,
    // Google keeps its own due date; only the time belongs to the Planner.
    scheduledDate: next?.date ?? (task.googleTask ? task.scheduledDate : undefined),
    scheduledTime: next && !next.allDay ? next.startTime : undefined,
  };
}

export function taskPlannerScheduleError(data: ControlAppData, before: TaskItem, after: TaskItem): string | undefined {
  if (followTask(data, before, after)?.overflow) {
    return tr("With this time, a Planner block for this task would run past midnight. Move the block earlier in the Planner first.");
  }
  if (!after.scheduledDate || !after.scheduledTime || before.scheduledTime === after.scheduledTime) return;
  const block = plannerPlacement(data, before);
  if (block && hhmmToMinutes(after.scheduledTime) + placementDuration(block) > 1439) {
    return tr("That Planner block would extend past midnight. Choose an earlier time.");
  }
}

function updatePlannerSchedule(data: ControlAppData, before: TaskItem, after: TaskItem): ControlAppData {
  if (before.scheduledDate === after.scheduledDate && before.scheduledTime === after.scheduledTime) return data;
  const block = plannerPlacement(data, before);
  if (!block) return data;

  const date = after.scheduledDate;
  const time = after.scheduledTime;
  const now = new Date().toISOString();
  const source = data.plans[block.date];
  const plans = { ...data.plans };
  if (date !== block.date) {
    plans[block.date] = { ...source, blocks: source.blocks.filter(item => item.id !== block.id), updatedAt: now };
  }
  if (!date) {
    const tasks = after.source === 'calendar'
      ? data.tasks.map(task => task.id === after.id ? { ...task, source: 'manual' as const, sourceId: undefined } : task)
      : data.tasks;
    return { ...data, tasks, plans };
  }

  const moved: ScheduleBlock = {
    ...block, date, allDay: !time || undefined,
    startTime: time || block.startTime,
    endTime: time ? minutesToHHMM(hhmmToMinutes(time) + placementDuration(block)) : block.endTime,
    googleStart: undefined, googleEnd: undefined, updatedAt: now,
  };
  const target = plans[date] ?? { date, blocks: [], goals: [], timeWindows: [], isApproved: true, updatedAt: now };
  const blocks = date === block.date
    ? target.blocks.map(item => item.id === block.id ? moved : item)
    : [...target.blocks, moved];
  return { ...data, plans: { ...plans, [date]: { ...target, blocks, updatedAt: now } } };
}

export function saveTaskWithPlannerLink(data: ControlAppData, task: TaskItem, calendarAccountId?: string): ControlAppData {
  const previous = data.tasks.find(item => item.id === task.id);
  if (!previous || taskPlannerScheduleError(data, previous, task)) return data;
  const tasks = data.tasks.map(item => item.id === task.id ? task : item);
  const updated = syncTaskBlocks(updatePlannerSchedule({ ...data, tasks }, previous, task), previous, task, calendarAccountId);
  const blockId = task.source === 'calendar' ? task.sourceId : undefined;
  if (!blockId) return updated;
  for (const [date, plan] of Object.entries(updated.plans)) {
    const block = plan.blocks.find(item => item.id === blockId && blockMirrorsTask(item));
    if (!block) continue;
    if (!task.googleTask) {
      if (previous.completed === task.completed) break;
      const status = task.completed ? 'completed' : block.status === 'completed' ? 'approved' : block.status;
      if (status === block.status) break;
      return { ...updated, plans: { ...updated.plans, [date]: {
        ...plan, blocks: plan.blocks.map(item => item.id === blockId ? { ...item, status } : item),
      } } };
    }
    const native: TaskItem = {
      ...task, source: 'manual', sourceId: undefined,
      scheduledDate: task.scheduledDate ?? block.date,
      scheduledTime: block.allDay ? undefined : task.scheduledTime ?? block.startTime,
    };
    return {
      ...updated,
      tasks: updated.tasks.map(item => item.id === task.id ? native : item),
      plans: { ...updated.plans, [date]: {
        ...plan, blocks: plan.blocks.map(item => item.id === blockId ? { ...item, taskId: task.id } : item),
      } },
    };
  }
  return updated;
}

export function queueTaskCalendarDeletions(data: ControlAppData, blocks: ScheduleBlock[], accountId?: string): ControlAppData {
  if (!accountId || !blocks.length) return data;
  const queued = data.googleTaskCalendarDeletions ?? [];
  const known = new Set(queued.filter(item => item.accountId === accountId).map(item => item.blockId));
  const additions = blocks.filter(block => blockMirrorsTask(block) && !known.has(block.id)).map(block => ({
    accountId, blockId: block.id, eventId: block.googleCalendarEventId, calendarId: block.googleCalendarId,
  }));
  return additions.length ? { ...data, googleTaskCalendarDeletions: [...queued, ...additions] } : data;
}

export function deleteTasksFromData(data: ControlAppData, remove: (task: TaskItem) => boolean,
  options: { calendarAccountId?: string; keepPlannerBlocks?: boolean } = {},
): ControlAppData {
  const removed = data.tasks.filter(remove);
  if (!removed.length) return data;
  const removedIds = new Set(removed.map(task => task.id));
  const deletions = removed.flatMap(task => {
    const link = task.googleTask;
    return link && (link.remoteId || link.createAttempted) ? [{ localId: task.id, link }] : [];
  });
  const sourceIds = new Set(removed.flatMap(task => task.source === 'calendar' && task.sourceId ? [task.sourceId] : []));
  const removedBlocks: ScheduleBlock[] = [];
  let plans = data.plans;
  const completedSourceIds = new Set(removed.flatMap(task =>
    task.completed && task.source === 'calendar' && task.sourceId ? [task.sourceId] : []));
  for (const [day, plan] of Object.entries(data.plans)) {
    let changed = false;
    const blocks = plan.blocks.flatMap(block => {
      if (!blockMirrorsTask(block)) return [block];
      if (options.keepPlannerBlocks) {
        if (!completedSourceIds.has(block.id) || block.status === 'completed') return [block];
        changed = true;
        return [{ ...block, status: 'completed' as const }];
      }
      if (!sourceIds.has(block.id) && !removedIds.has(block.taskId ?? '')) return [block];
      changed = true;
      removedBlocks.push(block);
      return [];
    });
    if (!changed) continue;
    if (plans === data.plans) plans = { ...plans };
    plans[day] = { ...plan, blocks, updatedAt: new Date().toISOString() };
  }
  const obsidian = data.settings.obsidian;
  const notes = obsidian?.enabled && obsidian.vaultPath ? removed.filter(task => !isGoogleTask(task)).map(task => task.id) : [];
  return queueTaskCalendarDeletions({
    ...data, plans,
    ...(notes.length ? { obsidianNoteArchive: [...(data.obsidianNoteArchive ?? []), ...notes] } : {}),
    tasks: data.tasks.filter(task => !removedIds.has(task.id)),
    googleTaskDeletions: deletions.length ? [...(data.googleTaskDeletions ?? []), ...deletions] : data.googleTaskDeletions,
  }, removedBlocks, options.calendarAccountId);
}

/** Keep concurrent user edits for content changes and verify the snapshot before structural changes. */
export function applyGoogleTaskChanges(data: ControlAppData, mutations: GoogleApplyMutations): ControlAppData | null {
  const changes = mutations.taskChanges ?? [];
  const acknowledgements = mutations.acknowledgedTaskDeletions ?? [];
  const acknowledgedCalendar = new Set((mutations.acknowledgedTaskCalendarDeletions ?? []).map(entry => JSON.stringify(entry)));
  if (!changes.length && !acknowledgements.length && !acknowledgedCalendar.size) return data;
  const tasks = new Map(data.tasks.map(task => [task.id, task]));
  for (const { localId, expected, task, mergeEdits } of changes) {
    const current = tasks.get(localId) ?? null;
    const link = task?.googleTask;
    if (!expected && link && data.googleTaskDeletions?.some(deletion =>
      deletion.localId === localId || (link.remoteId && deletion.link.remoteId === link.remoteId &&
        deletion.link.accountId === link.accountId && deletion.link.listId === link.listId))) return null;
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
      scheduledTime: current.scheduledTime === expected.scheduledTime && current.scheduledDate === expected.scheduledDate
        ? task.scheduledTime : current.scheduledTime,
      completed: keepLocalCompletion ? current.completed : task.completed,
      completedAt: keepLocalCompletion ? current.completedAt : task.completedAt,
      parentTaskId: current.parentTaskId === expected.parentTaskId ? task.parentTaskId : current.parentTaskId,
      googleTask: task.googleTask,
    });
  }
  const acknowledged = new Set(acknowledgements.map(deletion => JSON.stringify(deletion)));
  let updated: ControlAppData = {
    ...data,
    tasks: [...tasks.values()],
    googleTaskCalendarDeletions: data.googleTaskCalendarDeletions?.filter(entry => !acknowledgedCalendar.has(JSON.stringify(entry))),
    googleTaskDeletions: data.googleTaskDeletions?.filter(deletion => !acknowledged.has(JSON.stringify(deletion))),
  };
  const previousTasks = new Map(data.tasks.map(task => [task.id, task]));
  for (const { localId } of changes) {
    const before = previousTasks.get(localId);
    const after = tasks.get(localId);
    if (before && after) updated = syncTaskBlocks(updatePlannerSchedule(updated, before, after), before, after);
  }
  return updated;
}
