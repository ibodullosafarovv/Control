import type {
  ControlAppData, GoogleApplyMutations, GoogleTaskCalendarDeletion, GoogleTaskDeletion, ScheduleBlock, TaskItem,
} from '../../src/desktop/types';

/**
 * Google-derived records in the workspace, and the helpers that keep them out
 * of plaintext files. Electron-free so it can be unit tested.
 */

import {
  GOOGLE_BLOCK_FIELDS, GOOGLE_TASK_LABEL, googleBlockIds, googleTaskBlockFilter, isGoogleBlock, isGoogleTask, isImportedGoogleTask,
} from '../../src/desktop/services/googleDataScope';

export interface GoogleSidecar {
  v: 1;
  calendarEmail?: string;
  tasks: Array<{ i: number; task: TaskItem }>;
  blocks: Array<{ date: string; i: number; block: ScheduleBlock }>;
  googleTaskDeletions?: GoogleTaskDeletion[];
  googleTaskCalendarDeletions?: GoogleTaskCalendarDeletion[];
  /** Google task titles copied into Control's own records (by record id). */
  fields?: {
    notes?: Array<{ id: string; taskTitle: string }>;
    blocks?: Array<{ id: string; taskTitle?: string; modeName?: string; description?: string }>;
    sessions?: Array<{ id: string; taskTitles?: string[]; completedTaskTitles?: string[] }>;
  };
}

export function isSidecar(value: unknown): value is GoogleSidecar {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const optionalList = (x: unknown) => x === undefined || Array.isArray(x);
  return v.v === 1 && (v.calendarEmail === undefined || typeof v.calendarEmail === 'string') && Array.isArray(v.tasks) && Array.isArray(v.blocks) &&
    v.tasks.every(e => !!e && Number.isInteger((e as { i: unknown }).i) && typeof (e as { task: unknown }).task === 'object') &&
    v.blocks.every(e => !!e && Number.isInteger((e as { i: unknown }).i) && typeof (e as { date: unknown }).date === 'string' &&
      typeof (e as { block: unknown }).block === 'object') &&
    optionalList(v.googleTaskDeletions) && optionalList(v.googleTaskCalendarDeletions) &&
    (v.fields === undefined || (!!v.fields && typeof v.fields === 'object'));
}

export function sidecarIsEmpty(s: GoogleSidecar): boolean {
  return !s.calendarEmail && !s.tasks.length && !s.blocks.length && !s.googleTaskDeletions?.length && !s.googleTaskCalendarDeletions?.length &&
    !s.fields?.notes?.length && !s.fields?.blocks?.length && !s.fields?.sessions?.length;
}

/** True when there is nothing of the user's own to lose. */
export function isEmptyWorkspace(data: ControlAppData): boolean {
  return !data.tasks.length && !data.sessions.length && !data.notes?.length &&
    !Object.values(data.plans).some(plan => plan.blocks.length);
}

/**
 * Synced Google records (events, tasks, queued Google changes), excluding
 * titles copied into Control's own history and notes.
 */
export function hasSyncedGoogleData(data: ControlAppData): boolean {
  if (data.googleTaskDeletions?.length || data.googleTaskCalendarDeletions?.length) return true;
  // A task linked through a Google block only matters if that block is present,
  // which already makes the workspace contain synced data.
  return data.tasks.some(task => isGoogleTask(task)) ||
    Object.values(data.plans || {}).some(plan => plan.blocks?.some(isGoogleBlock));
}

/** Separate Google-derived records (with their positions) from the rest of the workspace. */
export function splitGoogleData(data: ControlAppData): { base: ControlAppData; sidecar: GoogleSidecar } {
  const ids = googleBlockIds(data);
  const sidecar: GoogleSidecar = { v: 1, tasks: [], blocks: [] };
  const tasks: TaskItem[] = [];
  const googleTaskIds = new Set<string>();
  data.tasks.forEach((task, i) => {
    if (isGoogleTask(task, ids)) { sidecar.tasks.push({ i, task }); googleTaskIds.add(task.id); }
    else tasks.push(task);
  });
  // Imported Google task IDs stay recognisable after the task itself is deleted.
  const fromGoogleTask = (taskId?: string) => !!taskId && (googleTaskIds.has(taskId) || taskId.startsWith('gtask-'));
  const ofGoogleTask = googleTaskBlockFilter(data);
  // A block already split carries nothing to protect; splitting it again would look like new data.
  const hasGoogleTitle = (block: ScheduleBlock) => ofGoogleTask(block) &&
    (block.modeName !== GOOGLE_TASK_LABEL || block.taskTitle !== undefined || block.description !== undefined);
  const fields: NonNullable<GoogleSidecar['fields']> = {};
  const plans: ControlAppData['plans'] = {};
  for (const [date, plan] of Object.entries(data.plans || {})) {
    const affected = (block: ScheduleBlock) => ids.has(block.id) || hasGoogleTitle(block);
    if (!(plan.blocks || []).some(affected)) { plans[date] = plan; continue; }
    const blocks: ScheduleBlock[] = [];
    plan.blocks.forEach((block, i) => {
      if (ids.has(block.id)) { sidecar.blocks.push({ date, i, block }); return; }
      if (hasGoogleTitle(block)) {
        const { taskTitle, modeName, description } = block;
        (fields.blocks ??= []).push({
          id: block.id, modeName,
          ...(taskTitle !== undefined ? { taskTitle } : {}), ...(description !== undefined ? { description } : {}),
        });
        // A block's own title is stored as its modeName.
        const kept = { ...block, modeName: GOOGLE_TASK_LABEL };
        delete kept.taskTitle;
        delete kept.description;
        blocks.push(kept);
        return;
      }
      blocks.push(block);
    });
    plans[date] = { ...plan, blocks };
  }
  const notes = data.notes?.map(note => {
    if (note.taskTitle === undefined || !fromGoogleTask(note.taskId)) return note;
    (fields.notes ??= []).push({ id: note.id, taskTitle: note.taskTitle });
    const kept = { ...note };
    delete kept.taskTitle;
    return kept;
  });
  const sessions = data.sessions?.map(session => {
    if (!session.taskIds?.some(fromGoogleTask) || (!session.taskTitles && !session.completedTaskTitles)) return session;
    const entry: { id: string; taskTitles?: string[]; completedTaskTitles?: string[] } = { id: session.id };
    const kept = { ...session };
    if (session.taskTitles) { entry.taskTitles = session.taskTitles; delete kept.taskTitles; }
    if (session.completedTaskTitles) { entry.completedTaskTitles = session.completedTaskTitles; delete kept.completedTaskTitles; }
    (fields.sessions ??= []).push(entry);
    return kept;
  });
  if (fields.blocks || fields.notes || fields.sessions) sidecar.fields = fields;
  const { userEmail, ...googleCalendar } = data.settings.googleCalendar;
  if (userEmail) sidecar.calendarEmail = userEmail;
  const base: ControlAppData = { ...data, tasks, plans, settings: { ...data.settings, googleCalendar } };
  if (notes) base.notes = notes;
  if (sessions) base.sessions = sessions;
  if (data.googleTaskDeletions?.length) sidecar.googleTaskDeletions = data.googleTaskDeletions;
  if (data.googleTaskCalendarDeletions?.length) sidecar.googleTaskCalendarDeletions = data.googleTaskCalendarDeletions;
  delete base.googleTaskDeletions;
  delete base.googleTaskCalendarDeletions;
  return { base, sidecar };
}

/** Reinsert Google-derived records at their original positions. */
export function mergeGoogleData(base: ControlAppData, sidecar: GoogleSidecar): ControlAppData {
  const tasks = [...base.tasks];
  for (const { i, task } of [...sidecar.tasks].sort((a, b) => a.i - b.i)) tasks.splice(Math.min(i, tasks.length), 0, task);
  const plans = { ...base.plans };
  for (const { date, i, block } of [...sidecar.blocks].sort((a, b) => a.i - b.i)) {
    const plan = plans[date];
    if (!plan) continue; // The day was removed together with its blocks.
    const blocks = [...plan.blocks];
    blocks.splice(Math.min(i, blocks.length), 0, block);
    plans[date] = { ...plan, blocks };
  }
  const f = sidecar.fields;
  if (f?.blocks?.length) {
    const entries = new Map(f.blocks.map(entry => [entry.id, entry]));
    for (const [date, plan] of Object.entries(plans)) {
      if (!plan.blocks.some(block => entries.has(block.id))) continue;
      plans[date] = { ...plan, blocks: plan.blocks.map(block => {
        const entry = entries.get(block.id);
        if (!entry) return block;
        const next = { ...block };
        if (entry.taskTitle !== undefined) next.taskTitle = entry.taskTitle;
        // A name or note given while the Google data was locked is newer.
        if (entry.modeName !== undefined && block.modeName === GOOGLE_TASK_LABEL) next.modeName = entry.modeName;
        if (entry.description !== undefined) next.description ??= entry.description;
        return next;
      }) };
    }
  }
  const merged: ControlAppData = { ...base, tasks, plans };
  if (sidecar.calendarEmail) {
    merged.settings = {
      ...base.settings,
      googleCalendar: { ...base.settings.googleCalendar, userEmail: sidecar.calendarEmail },
    };
  }
  if (f?.notes?.length && base.notes) {
    const titles = new Map(f.notes.map(entry => [entry.id, entry.taskTitle]));
    merged.notes = base.notes.map(note => titles.has(note.id) ? { ...note, taskTitle: titles.get(note.id) } : note);
  }
  if (f?.sessions?.length && base.sessions) {
    const entries = new Map(f.sessions.map(entry => [entry.id, entry]));
    merged.sessions = base.sessions.map(session => {
      const entry = entries.get(session.id);
      if (!entry) return session;
      const next = { ...session };
      if (entry.taskTitles) next.taskTitles = entry.taskTitles;
      if (entry.completedTaskTitles) next.completedTaskTitles = entry.completedTaskTitles;
      return next;
    });
  }
  if (sidecar.googleTaskDeletions?.length) merged.googleTaskDeletions = sidecar.googleTaskDeletions;
  if (sidecar.googleTaskCalendarDeletions?.length) merged.googleTaskCalendarDeletions = sidecar.googleTaskCalendarDeletions;
  return merged;
}

/**
 * Control keeps only the parts of a raw Google event it reads back
 * (syncEngine.hasTaskResource): whether the event is a Google task record.
 */
export function minimizeGoogleRaw(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  try {
    const event = JSON.parse(raw) as Record<string, unknown> | null;
    if (!event || typeof event !== 'object') return undefined;
    const kept: Record<string, string> = {};
    for (const key of ['kind', 'eventType', 'taskId']) {
      if (typeof event[key] === 'string' && event[key]) kept[key] = (event[key] as string).slice(0, 200);
    }
    if (kept.kind === 'calendar#event') delete kept.kind;
    return Object.keys(kept).length ? JSON.stringify(kept) : undefined;
  } catch {
    return undefined;
  }
}

/** Shrink stored raw events in existing data. Returns the same object when nothing changed. */
export function minimizeStoredEvents(data: ControlAppData): ControlAppData {
  let changed = false;
  const plans: ControlAppData['plans'] = {};
  for (const [date, plan] of Object.entries(data.plans || {})) {
    if (!(plan.blocks || []).some(block => block.googleRaw !== undefined)) { plans[date] = plan; continue; }
    plans[date] = {
      ...plan,
      blocks: plan.blocks.map(block => {
        if (block.googleRaw === undefined) return block;
        const raw = minimizeGoogleRaw(block.googleRaw);
        if (raw === block.googleRaw) return block;
        changed = true;
        const next = { ...block };
        if (raw === undefined) delete next.googleRaw; else next.googleRaw = raw;
        return next;
      }),
    };
  }
  return changed ? { ...data, plans } : data;
}

/**
 * Changes that remove locally synced Google data. Events and tasks that came
 * from Google are removed; Control's own planner blocks and tasks are kept and
 * only lose their Google links. Queued Google deletions are dropped, so
 * nothing can be deleted in Google afterwards. The changes never reach Google:
 * the caller disconnects and clears sync state first.
 */
export const REMOVAL_BATCH = 100; // Matches the IPC limits for task changes and acknowledgements.

export function localGoogleRemoval(data: ControlAppData, requestId: string): GoogleApplyMutations | null {
  const ids = googleBlockIds(data);
  const upserts: GoogleApplyMutations['upserts'] = [];
  const removals: GoogleApplyMutations['removals'] = [];
  const removedBlocks = new Set<string>();
  for (const [date, plan] of Object.entries(data.plans || {})) {
    for (const block of plan.blocks || []) {
      if (!ids.has(block.id)) continue;
      if (block.source === 'google') {
        removals.push({ localId: block.id, date });
        removedBlocks.add(block.id);
      } else {
        const kept = { ...block };
        for (const field of GOOGLE_BLOCK_FIELDS) delete kept[field];
        upserts.push({ localId: block.id, date, block: kept, expectedExisting: true });
      }
    }
  }
  const removedTasks = new Set(data.tasks.filter(task => isImportedGoogleTask(task) ||
    (task.source === 'calendar' && !!task.sourceId && removedBlocks.has(task.sourceId))).map(task => task.id));
  const taskChanges: NonNullable<GoogleApplyMutations['taskChanges']> = [];
  for (const task of data.tasks) {
    if (removedTasks.has(task.id)) { taskChanges.push({ localId: task.id, expected: task, task: null }); continue; }
    const orphaned = !!task.parentTaskId && (removedTasks.has(task.parentTaskId) || task.parentTaskId.startsWith('gtask-'));
    if (!task.googleTask && !orphaned) continue;
    const kept = { ...task };
    delete kept.googleTask;
    if (orphaned) delete kept.parentTaskId;
    taskChanges.push({ localId: task.id, expected: task, task: kept });
  }
  // One bounded batch; the caller repeats until nothing is left. Tasks go
  // first so calendar copies are still recognised by their source block.
  const tasksFirst = taskChanges.length > 0;
  const mutations: GoogleApplyMutations = {
    requestId,
    upserts: tasksFirst ? [] : upserts.slice(0, 10 * REMOVAL_BATCH),
    removals: tasksFirst ? [] : removals.slice(0, 10 * REMOVAL_BATCH),
    taskChanges: taskChanges.slice(0, REMOVAL_BATCH),
  };
  if (data.googleTaskDeletions?.length) mutations.acknowledgedTaskDeletions = data.googleTaskDeletions.slice(0, REMOVAL_BATCH);
  if (data.googleTaskCalendarDeletions?.length) {
    mutations.acknowledgedTaskCalendarDeletions = data.googleTaskCalendarDeletions.slice(0, REMOVAL_BATCH);
  }
  const empty = !upserts.length && !removals.length && !taskChanges.length &&
    !mutations.acknowledgedTaskDeletions && !mutations.acknowledgedTaskCalendarDeletions;
  return empty ? null : mutations;
}
