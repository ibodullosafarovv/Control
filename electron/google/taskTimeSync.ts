import { randomUUID } from 'node:crypto';
import type { ControlAppData, GoogleApplyMutations, GoogleApplyResult } from '../../src/types';
import type { GoogleTaskTimesApi } from './taskTimesApi';
import { stripTaskTimeMarker, taskTimeMarker } from './taskTimeIdentity';
import type { GoogleTaskResource, GoogleTasksApi } from './tasksApi';

interface TaskTimeSyncPorts {
  api: Pick<GoogleTaskTimesApi, 'listTimedTasks' | 'updateTime'>;
  rest: Pick<GoogleTasksApi, 'getTask' | 'patchTask'>;
  getData(): ControlAppData;
  apply(mutations: GoogleApplyMutations): Promise<GoogleApplyResult>;
  timeZone: string;
}

function taskLink(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://tasks.google.com' || url.username || url.password) return;
    if (/^\/task\/[\w-]+$/.test(url.pathname)) return url.pathname;
  } catch {
    // An invalid provider link cannot identify a task.
  }
}

function uniqueByLink<T>(items: T[], link: (item: T) => string | undefined): Map<string, T | null> {
  const byLink = new Map<string, T | null>();
  for (const item of items) {
    const key = taskLink(link(item));
    if (key) byLink.set(key, byLink.has(key) ? null : item);
  }
  return byLink;
}

export async function syncTaskTimes(
  ports: TaskTimeSyncPorts, accountId: string, listings: ReadonlyMap<string, GoogleTaskResource[]>,
): Promise<string | undefined> {
  const local = ports.getData().tasks.filter(task => {
    const link = task.googleTask;
    return !!task.scheduledDate && !!link?.remoteId && link.accountId === accountId && listings.has(link.listId);
  });
  if (!local.length) return;

  const timedRows = (await ports.api.listTimedTasks()).filter(item => !item.deleted);
  const remote = uniqueByLink(timedRows, row => row.link);
  const byId = new Map<string, (typeof timedRows)[number] | null>();
  for (const row of timedRows) byId.set(row.id, byId.has(row.id) ? null : row);
  const timedCandidates = new Set(timedRows.filter(row => row.scheduledTime)
    .map(row => JSON.stringify([row.title ?? '', row.scheduledDate])));
  const restRows = [...listings.entries()].flatMap(([listId, rows]) =>
    rows.filter(row => !row.deleted).map(row => ({ listId, row })));
  const restByLink = uniqueByLink(restRows, ({ row }) => row.webViewLink);
  const restById = new Map(restRows.map(item => [JSON.stringify([item.listId, item.row.id]), item]));

  const owners = new Map<string, number>();
  for (const task of ports.getData().tasks) {
    const link = task.googleTask;
    if (link?.accountId === accountId && link.timing) owners.set(link.timing.id, (owners.get(link.timing.id) ?? 0) + 1);
  }
  let warning: string | undefined;
  // Batch the proof reads. Bound temporary REST writes on every pass so large
  // accounts can make progress without fetching the MCP listing per task.
  const proofs: { listId: string; id: string; marker: string }[] = [];
  const proved = new Map<string, (typeof timedRows)[number]>();
  try {
    for (const task of local) {
      const link = task.googleTask!;
      const id = link.remoteId!;
      const rest = restById.get(JSON.stringify([link.listId, id]));
      if (!rest || link.timing || rest.row.assignmentInfo) continue;
      const url = taskLink(rest.row.webViewLink);
      const hasTimingCandidate = timedCandidates.has(JSON.stringify([rest.row.title ?? '', task.scheduledDate]));
      if ((!task.scheduledTime && !hasTimingCandidate) || (url && remote.has(url))) continue;
      const latest = await ports.rest.getTask(link.listId, id);
      const marker = taskTimeMarker(accountId, id);
      if (latest.id !== id || latest.deleted || latest.assignmentInfo || !latest.etag ||
          latest.due?.slice(0, 10) !== task.scheduledDate || (latest.notes?.length ?? 0) + marker.length > 8192) continue;
      if (JSON.stringify(ports.getData().tasks.find(item => item.id === task.id)) !== JSON.stringify(task)) continue;
      proofs.push({ listId: link.listId, id, marker });
      if (!latest.notes?.includes(marker)) {
        await ports.rest.patchTask(link.listId, id, { description: (latest.notes ?? '') + marker }, latest.etag);
      }
      if (proofs.length >= 10) break;
    }
    if (proofs.length) {
      const refreshed = (await ports.api.listTimedTasks()).filter(row => !row.deleted);
      for (const proof of proofs) {
        const matches = refreshed.filter(row => row.description?.includes(proof.marker));
        if (matches.length === 1 && refreshed.filter(row => row.id === matches[0].id).length === 1) {
          proved.set(JSON.stringify([proof.listId, proof.id]), matches[0]);
        }
      }
    }
  } finally {
    const cleanup = await Promise.allSettled(proofs.map(async ({ listId, id, marker }) => {
      const latest = await ports.rest.getTask(listId, id);
      if (latest.id !== id || latest.deleted) return;
      const notes = latest.notes ?? '';
      const description = stripTaskTimeMarker(notes, marker);
      if (notes === description) return;
      if (!latest.etag) throw new Error('Google did not provide a task version.');
      await ports.rest.patchTask(listId, id, { description }, latest.etag);
    }));
    if (cleanup.some(result => result.status === 'rejected')) {
      warning = 'Control will retry restoring notes on recently linked Google tasks.';
    }
  }

  for (const task of local) {
    const link = task.googleTask!;
    const key = JSON.stringify([link.listId, link.remoteId]);
    const rest = restById.get(key);
    const url = taskLink(rest?.row.webViewLink);
    const sharedLink = url && restByLink.get(url) === rest ? remote.get(url) : undefined;
    const linked = sharedLink && byId.get(sharedLink.id) === sharedLink ? sharedLink : undefined;
    const saved = link.timing && owners.get(link.timing.id) === 1 ? byId.get(link.timing.id) : undefined;
    const verified = linked ?? proved.get(key) ?? saved;
    const match = verified && rest && !rest.row.assignmentInfo && (!link.timing || link.timing.id === verified.id) &&
      (owners.get(verified.id) ?? 0) <= (link.timing ? 1 : 0) ? verified : undefined;
    if (!match) {
      if (task.scheduledTime || link.timing) {
        warning ??= 'Google could not verify the identity of some timed tasks. Their times were kept in Control.';
      }
      continue;
    }
    const day = task.scheduledDate!;
    if (match.scheduledDate !== day) {
      if (task.scheduledTime || link.timing) warning ??= 'Some task dates are still updating in Google. Control will retry their times.';
      continue;
    }

    const localTime = task.scheduledTime ?? null;
    const remoteTime = match.scheduledTime?.slice(0, 5) || null;
    const baseline = link.timing?.id === match.id ? link.timing : undefined;
    const localEdit = baseline
      ? localTime !== baseline.time || (baseline.date !== day && remoteTime === null && localTime !== null)
      : localTime !== null;
    // A local edit wins concurrent changes. A first sync with a local time
    // preserves that time, including after the date-only API reschedules it.
    const desired = localEdit ? localTime : remoteTime;
    if (desired === localTime && baseline?.date === day && baseline.time === desired && remoteTime === desired) continue;
    const current = ports.getData().tasks.find(item => item.id === task.id);
    if (JSON.stringify(current) !== JSON.stringify(task)) continue;
    if (desired !== remoteTime) {
      const updated = await ports.api.updateTime(match.id, desired, ports.timeZone);
      if (updated.scheduledDate !== day || (updated.scheduledTime?.slice(0, 5) || null) !== desired) {
        warning ??= 'Google did not confirm a task time. Control kept the local edit.';
        continue;
      }
    }
    const result = await ports.apply({
      requestId: `task-time-${randomUUID()}`, upserts: [], removals: [], taskChanges: [{
        localId: task.id, expected: task, mergeEdits: true, task: {
          ...task, scheduledTime: desired ?? undefined,
          googleTask: { ...link, timing: { id: match.id, date: day, time: desired } },
        },
      }],
    });
    if (!result.success) throw new Error('Task times could not be saved. Control will retry.');
    owners.set(match.id, 1);
  }
  return warning;
}
