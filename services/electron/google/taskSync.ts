import { createHash, randomUUID } from 'node:crypto';
import type { ControlAppData, GoogleApplyMutations, GoogleApplyResult, GoogleTaskFields, GoogleTaskLink, TaskItem } from '../../../src/desktop/types';
import { date } from '../validation';
import { GoogleApiError, isNotFoundError } from './api';
import type { GoogleTaskResource, GoogleTasksApi } from './tasksApi';

type TaskChange = NonNullable<GoogleApplyMutations['taskChanges']>[number];
type Deletions = NonNullable<GoogleApplyMutations['acknowledgedTaskDeletions']>;
type TaskApi = Pick<GoogleTasksApi, 'listTasks' | 'insertTask' | 'patchTask' | 'moveTask' | 'getTask' | 'deleteTask'>;

interface TaskSyncPorts {
  api: TaskApi;
  getData(): ControlAppData;
  apply(mutations: GoogleApplyMutations): Promise<GoogleApplyResult>;
}

function identity(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function importedId(accountId: string, listId: string, remoteId: string): string {
  return `gtask-${identity(accountId, listId, remoteId)}`;
}

function createMarker(accountId: string, listId: string, localId: string): string {
  return `[Control sync: ${identity(accountId, listId, localId)}]`;
}

function remoteFields(task: GoogleTaskResource, marker?: string): GoogleTaskFields {
  const day = task.due?.slice(0, 10);
  return {
    title: task.title ?? '',
    description: task.notes === marker ? '' : task.notes ?? '',
    scheduledDate: date(day) ? day : null,
    completed: task.status === 'completed',
    parentId: task.parent ?? null,
  };
}

function localFields(task: TaskItem, tasks: Map<string, TaskItem>, link: GoogleTaskLink): GoogleTaskFields {
  const parent = task.parentTaskId ? tasks.get(task.parentTaskId)?.googleTask : undefined;
  const baselineParent = link.baseline?.parentId;
  const unresolvedParent = baselineParent && task.parentTaskId === importedId(link.accountId, link.listId, baselineParent);
  return {
    title: task.title,
    description: task.description ?? '',
    scheduledDate: task.scheduledDate ?? null,
    completed: task.completed,
    parentId: parent?.accountId === link.accountId && parent.listId === link.listId
      ? parent.remoteId ?? null : unresolvedParent ? baselineParent : null,
  };
}

function mergeFields(local: GoogleTaskFields, remote: GoogleTaskFields, baseline: GoogleTaskFields): GoogleTaskFields {
  return {
    title: local.title === baseline.title ? remote.title : local.title,
    description: local.description === baseline.description ? remote.description : local.description,
    scheduledDate: local.scheduledDate === baseline.scheduledDate ? remote.scheduledDate : local.scheduledDate,
    completed: local.completed === baseline.completed ? remote.completed : local.completed,
    parentId: local.parentId === baseline.parentId ? remote.parentId : local.parentId,
  };
}

function taskPatch(desired: GoogleTaskFields, remote: GoogleTaskFields): Partial<GoogleTaskFields> {
  const patch: Partial<GoogleTaskFields> = {};
  if (remote.title !== desired.title) patch.title = desired.title;
  if (remote.description !== desired.description) patch.description = desired.description;
  if (remote.scheduledDate !== desired.scheduledDate) patch.scheduledDate = desired.scheduledDate;
  if (remote.completed !== desired.completed) patch.completed = desired.completed;
  return patch;
}

function assertWritable(fields: Partial<GoogleTaskFields>): void {
  if ((fields.title?.length ?? 0) > 1024 || (fields.description?.length ?? 0) > 8192) {
    throw new Error('A task exceeds Google’s title or description limit. Shorten it in Control to resume sync.');
  }
}

function withRemoteFields(
  task: TaskItem, fields: GoogleTaskFields, link: GoogleTaskLink, remote: GoogleTaskResource,
  localIdForRemote: (remoteId: string) => string,
): TaskItem {
  return {
    ...task,
    title: fields.title,
    description: fields.description || undefined,
    scheduledDate: fields.scheduledDate ?? undefined,
    completed: fields.completed,
    completedAt: fields.completed ? remote.completed || task.completedAt || new Date().toISOString() : undefined,
    parentTaskId: fields.parentId ? localIdForRemote(fields.parentId) : undefined,
    googleTask: {
      accountId: link.accountId, listId: link.listId, remoteId: remote.id, baseline: fields,
      ...(link.remoteId === remote.id && link.timing ? { timing: link.timing } : {}),
    },
  };
}

function rejectedInsert(error: unknown): boolean {
  // A normal 4xx is an explicit rejection. A lost response, gateway timeout,
  // or malformed success stays ambiguous and must never replay an insert.
  return error instanceof GoogleApiError && error.status >= 400 && error.status < 500
    && ![408, 409, 499].includes(error.status);
}

/** Google can take a moment to list a new task, so one empty look proves nothing. */
const CHECKS_BEFORE_RESEND = 3;
const WAIT_BEFORE_RESEND_MS = 2 * 60_000;

const uploadUnknown = (link?: GoogleTaskLink) => !!link?.createAttempted && !link.remoteId;

export class TaskSyncEngine {
  /** Complete checks that did not find a task whose upload was cut off. */
  private readonly missing = new Map<string, { checks: number; since: number }>();
  /** Tasks the person asked to send again. Used by one sync only. */
  private readonly approved = new Set<string>();

  constructor(private readonly ports: TaskSyncPorts) {}

  unconfirmed(accountId: string | undefined): { id: string; title: string }[] {
    return this.ports.getData().tasks.filter(task => {
      const seen = this.missing.get(task.id);
      return task.googleTask?.accountId === accountId && uploadUnknown(task.googleTask) && !!seen &&
        seen.checks >= CHECKS_BEFORE_RESEND && Date.now() - seen.since >= WAIT_BEFORE_RESEND_MS;
    }).slice(0, 20).map(({ id, title }) => ({ id, title }));
  }

  /** The next sync looks for the task once more and sends it only if it is still not there. */
  approveResend(localId: string): void { this.approved.add(localId); }

  /** The sync may have stopped before it reached the task. Do not send it later unasked. */
  forgetResend(): void { this.approved.clear(); }

  private async apply(changes: TaskChange[], acknowledged: Deletions = []): Promise<void> {
    if (!changes.length && !acknowledged.length) return;
    const result = await this.ports.apply({
      requestId: `tasks-${randomUUID()}`, upserts: [], removals: [],
      taskChanges: changes, acknowledgedTaskDeletions: acknowledged,
    });
    if (!result.success) throw new Error('Tasks changed while syncing or could not be saved. Control will retry.');
  }

  async syncLists(accountId: string, listIds: string[]): Promise<string | undefined> {
    try { return await this.reconcileLists(accountId, listIds); } finally { this.approved.clear(); }
  }

  private async reconcileLists(accountId: string, listIds: string[]): Promise<string | undefined> {
    const listings = new Map<string, GoogleTaskResource[]>();
    for (const listId of listIds) listings.set(listId, await this.ports.api.listTasks(listId));

    // A task moved in Google can appear in a new list under the same ID.
    // Rebind only when both selected lists have been fully read and a single
    // destination has a live row, so paging cannot masquerade as a move.
    const locations = new Map<string, string[]>();
    const published = new Map<string, Set<string>>();
    for (const [listId, resources] of listings) {
      const liveIds = new Set(resources.filter(task => !task.deleted).map(task => task.id));
      published.set(listId, liveIds);
      for (const id of liveIds) {
        const lists = locations.get(id) ?? [];
        lists.push(listId);
        locations.set(id, lists);
      }
    }
    const data = this.ports.getData();
    const owners = new Map<string, number>();
    for (const task of data.tasks) {
      const link = task.googleTask;
      if (link?.accountId === accountId && link.remoteId) owners.set(link.remoteId, (owners.get(link.remoteId) ?? 0) + 1);
    }
    let changes: TaskChange[] = [];
    for (const task of data.tasks) {
      const link = task.googleTask;
      if (link?.accountId !== accountId || !link.remoteId || owners.get(link.remoteId) !== 1) continue;
      const original = published.get(link.listId);
      const destinations = locations.get(link.remoteId);
      if (!original || original.has(link.remoteId) || destinations?.length !== 1) continue;
      changes.push({ localId: task.id, expected: task, task: { ...task, googleTask: { ...link, listId: destinations[0] } } });
      if (changes.length === 100) {
        await this.apply(changes);
        changes = [];
      }
    }
    await this.apply(changes);

    const deletionList = (link: GoogleTaskLink) => {
      if (!link.remoteId) return link.listId;
      const original = published.get(link.listId);
      const destinations = locations.get(link.remoteId);
      // Reconcile a queued delete at the same unambiguous destination that
      // would have been used to rebind a live local task after a Google move.
      return original && !original.has(link.remoteId) && destinations?.length === 1
        ? destinations[0] : link.listId;
    };
    let warning: string | undefined;
    for (const [listId, tasks] of listings) {
      const current = await this.reconcileList(accountId, listId, tasks, deletionList);
      warning ??= current;
    }
    return warning;
  }

  private async reconcileList(accountId: string, listId: string, resources: GoogleTaskResource[],
    deletionList: (link: GoogleTaskLink) => string): Promise<string | undefined> {
    const snapshot = this.ports.getData();
    const belongs = (link?: GoogleTaskLink) => link?.accountId === accountId && link.listId === listId;
    const linked = snapshot.tasks.filter(task => belongs(task.googleTask));
    const deletions = (snapshot.googleTaskDeletions ?? []).filter(entry =>
      entry.link.accountId === accountId && deletionList(entry.link) === listId);
    const byLocal = new Map(snapshot.tasks.map(task => [task.id, task]));
    // A listing can include a duplicate row when pages straddle an update.
    // Prefer a live row over an older tombstone within the same list.
    const remote = new Map<string, GoogleTaskResource>();
    for (const task of resources) {
      if (!remote.has(task.id) || !task.deleted) remote.set(task.id, task);
    }
    const byRemote = new Map<string, TaskItem>();
    const markerToRemote = new Map([...remote.values()].flatMap(task => task.notes ? [[task.notes, task] as const] : []));
    const remoteForLink = (localId: string, link: GoogleTaskLink) => link.remoteId
      ? remote.get(link.remoteId)
      : link.createAttempted ? markerToRemote.get(createMarker(accountId, listId, localId)) : undefined;
    for (const task of linked) {
      const link = task.googleTask!;
      const remoteId = link.remoteId ?? remoteForLink(task.id, link)?.id;
      if (remoteId) byRemote.set(remoteId, task);
    }
    const pendingDeletionIds = new Set(deletions.flatMap(({ localId, link }) => {
      const id = link.remoteId ?? remoteForLink(localId, link)?.id;
      return id ? [id] : [];
    }));
    const localIdForRemote = (id: string) => byRemote.get(id)?.id ?? importedId(accountId, listId, id);

    let warning: string | undefined;
    const recordFailure = (error: unknown) => {
      if (error instanceof GoogleApiError && ['transient', 'rate_limit', 'auth'].includes(error.kind)) throw error;
      warning ??= error instanceof Error ? error.message : 'A Google task change is pending.';
    };

    // Delete children first. Pause a parent's deletion while a surviving child
    // still references it so Google cannot remove an unselected child.
    const children = new Map<string, Set<string>>();
    for (const task of remote.values()) {
      if (!task.parent || task.deleted) continue;
      const siblings = children.get(task.parent) ?? new Set<string>();
      siblings.add(task.id);
      children.set(task.parent, siblings);
    }
    const depth = (id: string | undefined) => {
      const seen = new Set<string>();
      for (let parent = id && remote.get(id)?.parent; parent && !seen.has(parent); parent = remote.get(parent)?.parent) {
        seen.add(parent);
      }
      return seen.size;
    };
    for (const entry of deletions.sort((a, b) => depth(remoteForLink(b.localId, b.link)?.id) - depth(remoteForLink(a.localId, a.link)?.id))) {
      if (this.ports.getData().tasks.some(item => item.id === entry.localId)) continue;
      const task = remoteForLink(entry.localId, entry.link);
      if (!task && !entry.link.remoteId && entry.link.createAttempted) {
        warning ??= 'A deleted task’s upload could not be confirmed. Control is checking for it before retrying.';
        continue;
      }
      if (task && !task.deleted) {
        if (children.get(task.id)?.size) {
          warning ??= 'A Google task deletion is paused while the task has subtasks. Move or delete the subtasks first.';
          continue;
        }
        try {
          // If a backup restored the task, the queued deletion must not run.
          if (this.ports.getData().tasks.some(item => item.id === entry.localId)) continue;
          await this.ports.api.deleteTask(listId, task.id, task.etag);
          children.get(task.parent ?? '')?.delete(task.id);
        } catch (error) {
          if (!isNotFoundError(error)) {
            recordFailure(error);
            continue;
          }
        }
      }
      // A missing list row alone proves nothing. Confirm an explicit delete
      // has already landed with an ID-addressed read before acknowledging it.
      if (!task && entry.link.remoteId) {
        try {
          const direct = await this.ports.api.getTask(listId, entry.link.remoteId);
          if (!direct.deleted) {
            warning ??= 'A linked task is missing from its Google list. Control kept the pending deletion.';
            continue;
          }
        } catch (error) {
          if (!isNotFoundError(error)) {
            recordFailure(error);
            continue;
          }
        }
      }
      await this.apply([], [entry]);
    }

    let changes: TaskChange[] = [];
    let order = snapshot.tasks.reduce((max, task) => Math.max(max, task.order), 0);
    for (const task of remote.values()) {
      if (pendingDeletionIds.has(task.id)) continue;
      const local = byRemote.get(task.id);
      const notes = task.notes ?? '';
      // An older timed sync could leave its identity marker in Google task notes.
      const cleanNotes = notes.replace(`\n\n[Control time sync: ${identity(accountId, task.id)}]`, '');
      if (!task.deleted && cleanNotes !== notes) {
        if (!task.etag) {
          warning ??= 'Control is waiting to verify a Google task before restoring its notes.';
          continue;
        }
        try {
          const cleaned = await this.ports.api.patchTask(listId, task.id, { description: cleanNotes }, task.etag);
          Object.assign(task, cleaned, { notes: cleaned.notes ?? '' });
        } catch (error) {
          recordFailure(error);
          continue;
        }
      }
      if (task.deleted) {
        if (local) changes.push({ localId: local.id, expected: local, task: null });
      } else if (!local) {
        const id = localIdForRemote(task.id);
        if (!byLocal.has(id)) {
          const fields = remoteFields(task);
          const native = withRemoteFields({ id, title: '', completed: false, order: ++order, createdAt: new Date().toISOString() },
            fields, { accountId, listId }, task, localIdForRemote);
          changes.push({ localId: id, expected: null, task: native });
        }
      } else {
        const link = local.googleTask!;
        const marker = link.createAttempted ? createMarker(accountId, listId, local.id) : undefined;
        const fields = remoteFields(task, marker);
        if (link.createAttempted && !link.remoteId) {
          // Save the recovered ID before any request can clear the marker.
          const recovered = { ...local, googleTask: { ...link, remoteId: task.id, baseline: fields } };
          await this.apply([{ localId: local.id, expected: local, task: recovered }]);
          continue;
        }
        const pendingParent = local.parentTaskId && byLocal.get(local.parentTaskId)?.googleTask;
        if (pendingParent && belongs(pendingParent) && !pendingParent.remoteId) {
          warning ??= 'A subtask is waiting for its parent to sync.';
          continue;
        }
        const localValues = localFields(local, byLocal, link);
        // An ambiguous create has no confirmed baseline. Preserve the Control
        // copy, then remove the marker with an ID-addressed patch.
        const desired = link.baseline ? mergeFields(localValues, fields, link.baseline) : localValues;
        const patch = taskPatch(desired, fields);
        if (marker && task.notes === marker) patch.description = desired.description;
        let updated = task;
        try {
          if (Object.keys(patch).length || fields.parentId !== desired.parentId) {
            if (JSON.stringify(this.ports.getData().tasks.find(item => item.id === local.id)) !== JSON.stringify(local)) continue;
            assertWritable(patch);
            if (Object.keys(patch).length) updated = await this.ports.api.patchTask(listId, task.id, patch, updated.etag);
            if (fields.parentId !== desired.parentId) {
              updated = await this.ports.api.moveTask(listId, task.id, desired.parentId, updated.etag);
            }
            // Keep an unaccepted local edit dirty if the server normalized it.
            const actual = remoteFields(updated);
            if (Object.keys(taskPatch(desired, actual)).length || desired.parentId !== actual.parentId) {
              throw new Error('Google did not accept all task changes. Control kept the local edit.');
            }
          }
        } catch (error) {
          recordFailure(error);
          continue;
        }
        const next = withRemoteFields(local, desired, link, updated, localIdForRemote);
        if (JSON.stringify(next) !== JSON.stringify(local)) changes.push({ localId: local.id, expected: local, task: next, mergeEdits: true });
      }
      if (changes.length === 100) {
        await this.apply(changes);
        changes = [];
      }
    }
    await this.apply(changes);

    for (const local of linked) {
      const link = local.googleTask!;
      if (remoteForLink(local.id, link)) continue;
      const resend = uploadUnknown(link) && this.approved.has(local.id);
      if (uploadUnknown(link) && !resend) {
        const seen = this.missing.get(local.id);
        this.missing.set(local.id, { checks: (seen?.checks ?? 0) + 1, since: seen?.since ?? Date.now() });
      }
      if (link.remoteId || (link.createAttempted && !resend)) {
        warning ??= link.remoteId
          ? 'A linked task is missing from its Google list. Control kept the local copy.'
          : 'Google has not confirmed a task upload. Control is checking for it without uploading a duplicate.';
        continue;
      }
      const tasks = new Map(this.ports.getData().tasks.map(task => [task.id, task]));
      if (local.parentTaskId && !tasks.get(local.parentTaskId)?.googleTask?.remoteId) {
        warning ??= 'A subtask is waiting for its parent to sync.';
        continue;
      }
      const fields = localFields(local, tasks, link);
      try {
        assertWritable(fields);
      } catch (error) {
        recordFailure(error);
        continue;
      }
      const marker = createMarker(accountId, listId, local.id);
      const unclaimed = { ...link };
      delete unclaimed.createAttempted;
      const claimed = { ...local, googleTask: { ...unclaimed, createAttempted: true } };
      this.missing.delete(local.id);
      await this.apply([{ localId: local.id, expected: local, task: claimed }]);
      const claimedLink = JSON.stringify(claimed.googleTask);
      const current = this.ports.getData();
      if (!current.tasks.some(task => task.id === local.id && JSON.stringify(task.googleTask) === claimedLink)) {
        const removed = current.googleTaskDeletions?.find(entry =>
          entry.localId === local.id && JSON.stringify(entry.link) === claimedLink);
        // The create was claimed locally but no request was sent.
        if (removed) await this.apply([], [removed]);
        continue;
      }
      let inserted: GoogleTaskResource;
      try {
        inserted = await this.ports.api.insertTask(listId, { ...fields, description: marker });
      } catch (error) {
        if (rejectedInsert(error)) {
          const current = this.ports.getData();
          const latest = current.tasks.find(task => task.id === local.id);
          if (latest && JSON.stringify(latest.googleTask) === JSON.stringify(claimed.googleTask)) {
            await this.apply([{ localId: local.id, expected: latest, task: { ...latest, googleTask: unclaimed } }]);
          } else {
            const removed = current.googleTaskDeletions?.find(entry => entry.localId === local.id &&
              JSON.stringify(entry.link) === JSON.stringify(claimed.googleTask));
            if (removed) await this.apply([], [removed]);
          }
        }
        recordFailure(error);
        continue;
      }
      const baseline = remoteFields(inserted, marker);
      // Keep the marker until the remote ID is saved. A crash before the save
      // can recover the ID via the marker on the next complete list read.
      const mapped = { ...claimed, googleTask: { ...claimed.googleTask, remoteId: inserted.id, baseline } };
      await this.apply([{ localId: local.id, expected: claimed, task: mapped }]);
    }
    return warning;
  }
}
