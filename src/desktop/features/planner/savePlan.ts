import { tr } from '../../language';
import { cycleTaskId } from '../../services/sessionFlow';
import type { ActiveSessionState, ControlAppData, ControlSession, DayPlan, GoogleSyncStatus, ScheduleBlock, TaskItem } from '../../types';
import { queueTaskCalendarDeletions, saveTaskWithPlannerLink, scheduleAfterRemoval, syncTaskBlocks, taskDestinationForList } from '../../services/googleTaskData';
import { blockMirrorsTask } from '../../services/scheduleBlockKind';
import { preserveDateSuffix } from '../../services/taskTitles';
import { taskTiming, timingFromBlock, withoutCycleLabel } from '../../services/taskTiming';
import { buildPlanWithBlocks } from './planBlocks';
import type { PlannerSaveOptions } from './usePlannerBlocks';

export function taskForPlannerBlock(tasks: TaskItem[], block: ScheduleBlock): TaskItem | undefined {
  if (!blockMirrorsTask(block)) return undefined;
  return block.taskId ? tasks.find(task => task.id === block.taskId)
    : tasks.find(task => task.source === 'calendar' && task.sourceId === block.id);
}

function blockTime(block: ScheduleBlock): string | undefined {
  return block.allDay ? undefined : block.startTime;
}

function blockTitle(block: ScheduleBlock, modes: ControlAppData['modes']): string {
  return (block.modeName || modes.find(mode => mode.id === block.modeId)?.name || tr("Planned block")).trim();
}

/** Apply the editor's field changes over the current block, keeping concurrent edits. */
function mergeBlock(current: ScheduleBlock, base: ScheduleBlock, proposed: ScheduleBlock): ScheduleBlock {
  function applyField<K extends keyof ScheduleBlock>(key: K, merged: ScheduleBlock) {
    if (key === 'updatedAt' || key === 'createdAt') return;
    if (Object.is(base[key], current[key]) && !Object.is(base[key], proposed[key])) {
      merged[key] = proposed[key];
    }
  }
  const merged = { ...current };
  for (const key of new Set([...Object.keys(base), ...Object.keys(proposed)]) as Set<keyof ScheduleBlock>) {
    applyField(key, merged);
  }
  return merged;
}

export function savePlan(prev: ControlAppData, date: string, draft: DayPlan, options: PlannerSaveOptions | undefined,
  googleStatus: Pick<GoogleSyncStatus, 'tasks' | 'calendarAccountId'>): ControlAppData {
  const currentPlan = prev.plans[date];
  const previous = new Map(currentPlan?.blocks.map(block => [block.id, block]));
  const base = new Map((options?.baseBlocks ?? currentPlan?.blocks ?? []).map(block => [block.id, block]));
  const proposed = new Map(draft.blocks.map(block => [block.id, block]));
  const moved = options?.movedFrom;
  const sourcePlan = moved && prev.plans[moved.date];
  const source = sourcePlan && sourcePlan.blocks.find(block => block.id === moved.blockId);
  const editorBlock = options?.editedBlock;
  const tasks = new Map(prev.tasks.map(task => [task.id, task]));
  const mirrors = new Map(prev.tasks.flatMap(task => task.source === 'calendar' && task.sourceId
    ? [[task.sourceId, task] as const] : []));
  const blocks: ScheduleBlock[] = [];
  const placedTaskIds = new Set(Object.values(prev.plans).flatMap(plan =>
    plan.blocks.flatMap(block => block.taskId && blockMirrorsTask(block) ? [block.taskId] : [])));
  const occupiedCycles = new Map<string, Set<number>>();
  for (const plan of options?.placingCycles ? Object.values(prev.plans) : []) {
    for (const block of plan.blocks) {
      if (!block.taskId || block.cycleIndex == null || !blockMirrorsTask(block)) continue;
      const indices = occupiedCycles.get(block.taskId) ?? new Set<number>();
      indices.add(block.cycleIndex);
      occupiedCycles.set(block.taskId, indices);
    }
  }

  for (const [id, current] of previous) {
    const original = base.get(id);
    const update = proposed.get(id);
    if (original && !update) continue;
    blocks.push(update && original ? mergeBlock(current, editorBlock?.id === id ? editorBlock : original, update) : current);
  }

  let movedBlock: ScheduleBlock | undefined;
  for (const [id, update] of proposed) {
    // A block present in the editor's base and missing from storage was deleted.
    if (previous.has(id) || base.has(id)) continue;
    if (id === moved?.blockId) {
      if (!source) continue;
      movedBlock = mergeBlock(source, editorBlock ?? source, update);
      blocks.push(movedBlock);
    } else {
      const task = update.taskId && tasks.get(update.taskId);
      if (update.taskId && !task) continue;
      if (task && options?.placingCycles) {
        if (task.completed) continue;
        if (update.cycleIndex != null) {
          const indices = occupiedCycles.get(task.id) ?? new Set<number>();
          if (update.cycleIndex <= (task.cyclesCompleted ?? 0) ||
              update.cycleIndex > taskTiming(task, prev.modes).cycles || indices.has(update.cycleIndex)) continue;
          indices.add(update.cycleIndex);
          occupiedCycles.set(task.id, indices);
        } else if (Object.values(prev.plans).some(plan => plan.blocks.some(block =>
          block.taskId === task.id && block.cycleIndex == null && blockMirrorsTask(block)))) {
          continue;
        }
      }
      blocks.push(update);
    }
  }

  const nextById = new Map(blocks.map(block => [block.id, block]));
  const beforeById = new Map(previous);
  if (source && movedBlock) beforeById.set(source.id, source);

  for (const id of beforeById.keys()) {
    const mirror = mirrors.get(id);
    const after = nextById.get(id);
    if (!mirror || (after && blockMirrorsTask(after))) continue;
    // Preserve completed history and older adopted tasks when changing a block’s kind.
    // Deleting the block removes any unfinished mirror, regardless of its ID.
    if (mirror.completed || (after && !mirror.id.startsWith('task-cal-'))) {
      tasks.set(mirror.id, { ...mirror, source: 'manual', sourceId: undefined });
    } else {
      tasks.delete(mirror.id);
    }
  }

  // The first placed block provides a native task's schedule. Additional
  // placements are independent, and moving one updates the task only when it
  // corresponds to the task's current schedule.
  const addedByTask = new Map<string, ScheduleBlock>();
  for (const block of blocks) {
    if (!block.taskId || !blockMirrorsTask(block)) continue;
    const current = addedByTask.get(block.taskId);
    if (!beforeById.has(block.id) && (!current || block.startTime < current.startTime)) addedByTask.set(block.taskId, block);
  }

  for (const after of blocks) {
    if (!blockMirrorsTask(after)) continue;
    const before = beforeById.get(after.id);
    const mirror = mirrors.get(after.id);
    const task = after.taskId ? tasks.get(after.taskId) : mirror && tasks.get(mirror.id);
    if (task) {
      const expected = options?.expectedTask;
      const allow = (field: keyof TaskItem) => !expected || expected.id !== task.id || Object.is(task[field], expected[field]);
      const patch: Partial<TaskItem> = {};
      const standalone = !!mirror || (!!task.googleTask && after.cycleIndex == null);
      if (before && standalone) {
        if (before.description !== after.description && allow('description')) patch.description = after.description;
      }
      // The task owns its name and mode; an edit made on a block belongs to it.
      if (before) {
        const name = withoutCycleLabel(blockTitle(after, prev.modes));
        if (name !== withoutCycleLabel(blockTitle(before, prev.modes)) && allow('title')) patch.title = mirror ? name : preserveDateSuffix(task.title, name);
      }
      const modeSet = before ? before.modeId !== after.modeId : !!options?.placingCycles && !!after.taskId;
      if (modeSet && (task.modeId ?? '') !== after.modeId && allow('modeId')) patch.modeId = after.modeId || undefined;
      if (mirror && before && (before.status === 'completed') !== (after.status === 'completed') && allow('completed') && allow('completedAt')) {
        patch.completed = after.status === 'completed';
        patch.completedAt = patch.completed ? task.completedAt ?? draft.updatedAt : undefined;
      }
      const movedSchedule = before && (before.date !== after.date || blockTime(before) !== blockTime(after));
      const followsBlock = mirror
        ? !task.scheduledDate || (task.scheduledDate === before?.date && task.scheduledTime === (before && blockTime(before)))
        : before && task.scheduledDate === before.date && task.scheduledTime === blockTime(before);
      const firstPlacement = !mirror && addedByTask.get(task.id) === after &&
        !placedTaskIds.has(task.id);
      if (((movedSchedule && followsBlock) || firstPlacement) && allow('scheduledDate') && allow('scheduledTime')) {
        patch.scheduledDate = after.date;
        patch.scheduledTime = blockTime(after);
      }
      if (Object.keys(patch).length) tasks.set(task.id, { ...task, ...patch });
      continue;
    }
    // An existing task block without a mirror may have been deliberately
    // cleared. Only a new standalone task block can create a task.
    const id = `task-cal-${after.id}`;
    if (after.taskId || (before && blockMirrorsTask(before)) || tasks.has(id)) continue;
    const timing = options?.newTaskTiming?.blockId === after.id ? options.newTaskTiming.timing : timingFromBlock(after);
    tasks.set(id, {
      ...(timing ? { workMinutes: timing.work, breakMinutes: timing.rest, cycles: timing.cycles } : {}),
      id, title: blockTitle(after, prev.modes), description: after.description,
      completed: after.status === 'completed', order: tasks.size,
      modeId: after.modeId || undefined, createdAt: after.createdAt ?? draft.updatedAt,
      source: 'calendar', sourceId: after.id,
      scheduledDate: date, scheduledTime: blockTime(after),
    });
  }

  for (const [id, removed] of beforeById) {
    if (nextById.has(id) || !removed.taskId || !blockMirrorsTask(removed)) continue;
    const task = tasks.get(removed.taskId);
    if (task) tasks.set(task.id, scheduleAfterRemoval(task, removed, { ...prev.plans, [date]: { ...draft, blocks } }));
  }

  const plan = buildPlanWithBlocks(date, blocks, currentPlan, [], draft.updatedAt, [...beforeById.values()]);
  let updated: ControlAppData = {
    ...prev,
    plans: {
      ...prev.plans,
      ...(sourcePlan && movedBlock ? { [sourcePlan.date]: {
        ...sourcePlan, blocks: sourcePlan.blocks.filter(block => block.id !== movedBlock.id), updatedAt: draft.updatedAt,
      } } : {}),
      [date]: plan,
    },
    tasks: tasks.size === prev.tasks.length && prev.tasks.every(task => tasks.get(task.id) === task)
      ? prev.tasks : [...tasks.values()],
  };
  for (const before of prev.tasks) {
    const after = tasks.get(before.id);
    if (after && after !== before) updated = syncTaskBlocks(updated, before, after, googleStatus.calendarAccountId);
  }
  const googleBlock = options?.googleTask && nextById.get(options.googleTask.blockId);
  const destination = taskDestinationForList(googleStatus.tasks, options?.googleTask?.destination);
  const plannerTask = googleBlock && !googleBlock.taskId && taskForPlannerBlock(updated.tasks, googleBlock);
  const linked = destination && plannerTask && !plannerTask.spazioProjectId && !plannerTask.googleTask &&
    (!options?.expectedTask || prev.tasks.find(task => task.id === plannerTask.id) === options.expectedTask)
    ? saveTaskWithPlannerLink(updated, { ...plannerTask, googleTask: destination })
    : updated;
  const deleted = options?.deletedTaskBlock && previous.get(options.deletedTaskBlock.id);
  return deleted && !nextById.has(deleted.id)
    ? queueTaskCalendarDeletions(linked, [deleted], googleStatus.calendarAccountId)
    : linked;
}

/** Completing a session can update its mirror even when the block moved days. */
export function completePlannerBlock(data: ControlAppData, blockId: string, preferredDate: string): ControlAppData {
  const date = data.plans[preferredDate]?.blocks.some(block => block.id === blockId)
    ? preferredDate : Object.keys(data.plans).find(day => data.plans[day].blocks.some(block => block.id === blockId));
  if (!date) return data;
  const plan = data.plans[date];
  const block = plan.blocks.find(item => item.id === blockId);
  if (!block || block.status === 'completed' || !blockMirrorsTask(block)) return data;

  const mirror = !block.taskId ? taskForPlannerBlock(data.tasks, block) : undefined;
  return {
    ...data,
    tasks: mirror && !mirror.completed
      ? data.tasks.map(task => task.id === mirror.id
        ? { ...task, completed: true, completedAt: new Date().toISOString() } : task)
      : data.tasks,
    plans: { ...data.plans, [date]: {
      ...plan, blocks: plan.blocks.map(item => item.id === blockId ? { ...item, status: 'completed' } : item),
    } },
  };
}


export function creditTaskCycle(data: ControlAppData, taskId: string | null): ControlAppData {
  if (!taskId) return data;
  const tasks = data.tasks.map(task => {
    if (task.id !== taskId) return task;
    const done = (task.cyclesCompleted || 0) + 1;
    const total = Number.isFinite(task.cycles) ? task.cycles ?? 0 : 0;
    return { ...task, cyclesCompleted: total > 0 ? Math.min(total, done) : done };
  });
  return { ...data, tasks };
}

export function finishScheduledPlannerSession(
  data: ControlAppData, active: ActiveSessionState, summary: ControlSession,
): ControlAppData {
  if (!active.scheduledEndAt || Date.parse(summary.endTime) < active.scheduledEndAt || summary.status !== 'completed' ||
      !active.sourceBlockId || !active.sourceBlockDate) return data;
  const next = summary.completedCycles > active.completedCyclesCount ? creditTaskCycle(data, cycleTaskId(active)) : data;
  return summary.completedCycles >= active.totalCycles
    ? completePlannerBlock(next, active.sourceBlockId, active.sourceBlockDate)
    : next;
}
