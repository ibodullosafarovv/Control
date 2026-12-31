import type { ControlAppData, DayPlan, ScheduleBlock, TaskItem } from '../types';
import { GOOGLE_BLOCK_FIELDS } from './googleDataScope';
import { deleteTasksFromData, queueTaskCalendarDeletions } from './googleTaskData';
import { removeSessions, restoreSession } from './sessionRecord';

/** What a person can change by hand. Everything else in the workspace is recorded by Control or Google. */
export type Snapshot = Pick<ControlAppData, 'tasks' | 'plans' | 'notes' | 'noteFolders' | 'modes' | 'modeFolders' | 'sessions' |
  'googleTaskDeletions' | 'googleTaskCalendarDeletions' | 'settings'>;
/** Items that had to come back under a new id, by their old one. */
export type Renames = Map<string, string>;
type Item = { id: string };

const LISTS = ['tasks', 'notes', 'noteFolders', 'modes', 'modeFolders'] as const;
const freshId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const same = (a: unknown, b: unknown) => Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);

export function snapshot(data: ControlAppData): Snapshot {
  const { tasks, plans, notes, noteFolders, modes, modeFolders, sessions, googleTaskDeletions, googleTaskCalendarDeletions, settings } = data;
  return { tasks, plans, notes, noteFolders, modes, modeFolders, sessions, googleTaskDeletions, googleTaskCalendarDeletions, settings };
}

export function changed(before: Snapshot, after: Snapshot): boolean {
  return before.plans !== after.plans || before.sessions !== after.sessions || LISTS.some(key => before[key] !== after[key]);
}

const plannedBlocks = (plans: ControlAppData['plans']) =>
  new Map(Object.entries(plans).flatMap(([day, plan]) => plan.blocks.map(block => [block.id, { day, block }] as const)));

/** Names the item a change was about. */
export function changedItem(before: Snapshot, after: Snapshot): string {
  const pick = <T extends Item>(was: readonly T[] = [], now: readonly T[] = []) => {
    if (was === now) return undefined;
    const [old, next] = [new Map(was.map(item => [item.id, item])), new Map(now.map(item => [item.id, item]))];
    return was.find(item => next.get(item.id) !== item) ?? now.find(item => old.get(item.id) !== item);
  };
  const blocks = (plans: ControlAppData['plans']) => Object.values(plans).flatMap(plan => plan.blocks);
  const mode = pick(before.modes, after.modes);
  const folder = pick(before.modeFolders, after.modeFolders) ?? pick(before.noteFolders, after.noteFolders);
  return mode?.name ?? folder?.name ?? pick(before.tasks, after.tasks)?.title ??
    pick(blocks(before.plans), blocks(after.plans))?.modeName ?? pick(before.notes, after.notes)?.content.trim().split('\n')[0] ??
    pick(before.sessions, after.sessions)?.modeName ?? '';
}

/**
 * Take one change back in the latest data. `before` and `after` are the
 * workspace around that change; only what it touched is put back, and only
 * where nothing newer has replaced it, so work synced or recorded since stays.
 *
 * Google may already be deleting its copy of a removed item, and a restored
 * one sharing that identity could be removed again. So it comes back as a new
 * item, and the deletion finishes undisturbed.
 */
export function undoChange(data: ControlAppData, before: Snapshot, after: Snapshot,
  { renames = new Map(), calendarAccountId }: { renames?: Renames; calendarAccountId?: string } = {},
): { data: ControlAppData; renames: Renames } {
  const known: Renames = new Map(renames);
  const added: Renames = new Map();
  const now = new Date().toISOString();
  const idOf = (id: string): string => {
    let current = id;
    while (known.has(current)) current = known.get(current)!;
    return current;
  };
  const link = <T>(value: T): T => typeof value === 'string' ? idOf(value) as T : value;
  const rename = (id: string, prefix: string) => {
    const [old, next] = [idOf(id), freshId(prefix)];
    known.set(old, next);
    added.set(old, next);
  };

  /** Put back the fields this change set, unless they have been set again since. */
  const revert = <T extends Item>(current: T, was: T, then: T): T => {
    const next = { ...current } as Record<string, unknown>;
    const [old, set] = [was as Record<string, unknown>, then as Record<string, unknown>];
    let touched = false;
    for (const key of new Set([...Object.keys(old), ...Object.keys(set)])) {
      if (key === 'id' || key === 'updatedAt' || key === 'controlMinutes' || same(old[key], set[key])) continue;
      const linked = key === 'taskId' || key === 'sourceId' || key === 'parentTaskId';
      const [value, expected] = linked ? [link(old[key]), link(set[key])] : [old[key], set[key]];
      if (!same(next[key], expected)) continue;
      if (value === undefined) delete next[key]; else next[key] = value;
      touched = true;
    }
    if (!touched) return current;
    if ('updatedAt' in next) next.updatedAt = now;
    return next as unknown as T;
  };

  // Decide every new identity first, so links between restored items follow.
  const present = new Set(data.tasks.map(task => task.id));
  const kept = new Set(after.tasks.map(task => task.id));
  const lostTasks = before.tasks.filter(task => !kept.has(task.id) && !present.has(idOf(task.id)));
  const queuedTasks = new Set(after.googleTaskDeletions?.map(entry => entry.localId));
  const renamedTasks = new Set(lostTasks.filter(task => queuedTasks.has(task.id)).map(task => task.id));
  renamedTasks.forEach(id => rename(id, 'task'));

  const [oldBlocks, setBlocks, currentBlocks] = [plannedBlocks(before.plans), plannedBlocks(after.plans), plannedBlocks(data.plans)];
  const queuedBlocks = new Set(after.googleTaskCalendarDeletions?.map(entry => entry.blockId));
  const lostBlocks = [...oldBlocks.values()].filter(({ block }) => !setBlocks.has(block.id) && !currentBlocks.has(idOf(block.id)));
  const renamedBlocks = new Set(lostBlocks.filter(({ block }) => queuedBlocks.has(block.id) || block.googleCalendarEventId).map(({ block }) => block.id));
  renamedBlocks.forEach(id => rename(id, 'block'));

  let next = data;

  // The Planner.
  const plans = { ...data.plans };
  const edit = (day: string, change: (blocks: ScheduleBlock[]) => ScheduleBlock[]) => {
    const plan: DayPlan = plans[day] ?? { ...(before.plans[day] ?? { date: day, goals: [], timeWindows: [], isApproved: true }), blocks: [], updatedAt: now };
    plans[day] = { ...plan, blocks: change(plan.blocks), updatedAt: now };
  };
  const removedBlocks: ScheduleBlock[] = [];
  for (const [id, { block: then, day: setDay }] of setBlocks) {
    const current = currentBlocks.get(idOf(id));
    if (!current) continue;
    const was = oldBlocks.get(id);
    if (!was) {
      removedBlocks.push(current.block);
      edit(current.day, blocks => blocks.filter(block => block.id !== current.block.id));
      continue;
    }
    if (was.block === then && was.day === setDay) continue;
    const reverted = revert(current.block, was.block, then);
    if (was.day !== setDay && current.day === setDay) {
      edit(current.day, blocks => blocks.filter(block => block.id !== reverted.id));
      edit(was.day, blocks => [...blocks, reverted]);
    } else if (reverted !== current.block) {
      edit(current.day, blocks => blocks.map(block => block.id === reverted.id ? reverted : block));
    }
  }
  for (const { day, block } of lostBlocks) {
    const restored: ScheduleBlock = { ...block, id: idOf(block.id), ...(block.taskId ? { taskId: idOf(block.taskId) } : {}) };
    if (renamedBlocks.has(block.id)) {
      for (const field of GOOGLE_BLOCK_FIELDS) delete restored[field];
      delete restored.source;
    }
    edit(day, blocks => [...blocks, restored]);
  }
  if (Object.keys(plans).some(day => plans[day] !== data.plans[day])) next = { ...next, plans };
  next = queueTaskCalendarDeletions(next, removedBlocks, calendarAccountId);

  // Lists of tasks, notes, modes and folders.
  for (const key of LISTS) {
    if (before[key] === after[key]) continue;
    const [was, then] = [(before[key] ?? []) as Item[], (after[key] ?? []) as Item[]];
    const [wasById, thenById] = [new Map(was.map(item => [item.id, item])), new Map(then.map(item => [item.id, item]))];
    const extra = new Set(then.filter(item => !wasById.has(item.id)).map(item => idOf(item.id)));
    if (key === 'tasks') next = deleteTasksFromData(next, task => extra.has(task.id), { calendarAccountId });
    const current = (next[key] ?? []) as Item[];
    let list = current.filter(item => key === 'tasks' || !extra.has(item.id));
    for (const item of was) {
      const id = idOf(item.id);
      const index = list.findIndex(entry => entry.id === id);
      const set = thenById.get(item.id);
      if (set) {
        if (index >= 0 && set !== item) list[index] = revert(list[index], item, set);
      } else if (index < 0) {
        const restored = { ...item, id } as TaskItem;
        if (key === 'tasks') {
          if (restored.sourceId) restored.sourceId = idOf(restored.sourceId);
          if (restored.parentTaskId) restored.parentTaskId = idOf(restored.parentTaskId);
          if (renamedTasks.has(item.id) && restored.googleTask) {
            restored.googleTask = { accountId: restored.googleTask.accountId, listId: restored.googleTask.listId };
          }
        }
        list.splice(Math.min(was.indexOf(item), list.length), 0, restored);
      }
    }
    // Put a new order back only while it is still the one this change made.
    const wasOrder = was.filter(item => thenById.has(item.id)).map(item => idOf(item.id));
    const thenOrder = then.filter(item => wasById.has(item.id)).map(item => idOf(item.id));
    if (!same(wasOrder, thenOrder)) {
      const byId = new Map(list.map(item => [item.id, item]));
      const moved = new Set(thenOrder);
      if (same(list.filter(item => moved.has(item.id)).map(item => item.id), thenOrder.filter(id => byId.has(id)))) {
        const ordered = wasOrder.filter(id => byId.has(id)).map(id => byId.get(id)!);
        list = list.map(item => moved.has(item.id) ? ordered.shift()! : item);
      }
    }
    if (list.length !== current.length || list.some((item, index) => item !== current[index])) next = { ...next, [key]: list };
  }

  if (before.sessions !== after.sessions) {
    const [was, then] = [new Set(before.sessions.map(item => item.id)), new Set(after.sessions.map(item => item.id))];
    next = removeSessions(next, session => then.has(session.id) && !was.has(session.id));
    for (const session of before.sessions) if (!then.has(session.id)) next = restoreSession(next, session);
  }

  const mode = before.settings.defaultModeId;
  if (mode !== after.settings.defaultModeId && next.settings.defaultModeId === after.settings.defaultModeId &&
      next.modes.some(item => item.id === mode)) next = { ...next, settings: { ...next.settings, defaultModeId: mode } };

  // A note waiting to be archived in Obsidian belongs to a task that is back.
  const back = new Set(lostTasks.filter(task => !renamedTasks.has(task.id)).map(task => task.id));
  if (next.obsidianNoteArchive?.some(id => back.has(id))) {
    next = { ...next, obsidianNoteArchive: next.obsidianNoteArchive.filter(id => !back.has(id)) };
  }

  // Subtasks and history that named a task by its old id.
  if (renamedTasks.size) {
    const keys = <T>(record: Record<string, T> | undefined) => record &&
      Object.fromEntries(Object.entries(record).map(([id, value]) => [added.get(id) ?? id, value]));
    next = {
      ...next,
      tasks: next.tasks.map(task => task.parentTaskId && added.has(task.parentTaskId) ? { ...task, parentTaskId: added.get(task.parentTaskId) } : task),
      sessions: next.sessions.map(session => session.taskIds?.some(id => added.has(id)) ? {
        ...session, taskIds: session.taskIds.map(id => added.get(id) ?? id),
        ...(session.taskMinutes ? { taskMinutes: keys(session.taskMinutes) } : {}),
        ...(session.extraCycles ? { extraCycles: keys(session.extraCycles) } : {}),
      } : session),
    };
  }
  return { data: next, renames: added };
}
