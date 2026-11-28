import type { GoogleTaskFields, GoogleTaskListOption } from '../../src/types';
import { bool, calendarId, empty, isRecord, list, literal, optional, shape, str } from '../validation';
import { GoogleCalendarApi } from './api';

const taskResource = shape({
  id: calendarId,
  etag: optional(str),
  title: optional(str),
  notes: optional(str),
  webViewLink: optional(str),
  assignmentInfo: optional(isRecord),
  due: optional(str),
  status: optional(literal('needsAction', 'completed')),
  completed: optional(str),
  deleted: optional(bool),
  parent: optional(calendarId),
}, true);

const listResource = shape({ id: calendarId, title: str }, true);
const listsPage = shape({ items: optional(list(listResource, 100)), nextPageToken: optional(str) }, true);
const tasksPage = shape({ items: optional(list(taskResource, 100)), nextPageToken: optional(str) }, true);
const baseUrl = 'https://tasks.googleapis.com/tasks/v1';
export type GoogleTaskResource = typeof taskResource extends (value: unknown) => value is infer T ? T : never;

async function collectPages<T>(read: (pageToken?: string) => Promise<{ items?: T[]; nextPageToken?: string }>): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  do {
    const result = await read(token);
    items.push(...(result.items ?? []));
    token = result.nextPageToken;
    if (token) {
      if (seen.has(token) || seen.size >= 1000) throw new Error('Invalid Google Tasks pagination.');
      seen.add(token);
    }
  } while (token);
  return items;
}

function tasksPath(listId: string, remoteId?: string): string {
  const path = `/lists/${encodeURIComponent(listId)}/tasks`;
  return remoteId ? `${path}/${encodeURIComponent(remoteId)}` : path;
}

function taskBody(fields: Partial<GoogleTaskFields>) {
  return {
    title: fields.title,
    notes: fields.description,
    due: fields.scheduledDate ? `${fields.scheduledDate}T00:00:00.000Z` : fields.scheduledDate,
    status: fields.completed === undefined ? undefined : fields.completed ? 'completed' : 'needsAction',
    completed: fields.completed === false ? null : undefined,
  };
}

/** Uses the Calendar client's request and token lifecycle, with a fixed Tasks API origin. */
export class GoogleTasksApi extends GoogleCalendarApi {
  async listTaskLists(): Promise<GoogleTaskListOption[]> {
    const lists = await collectPages((pageToken) => this.request(listsPage, 'GET', '/users/@me/lists', {
      baseUrl, query: { maxResults: 100, pageToken },
    }));
    return lists.map(({ id, title }) => ({ id, title }));
  }

  listTasks(listId: string): Promise<GoogleTaskResource[]> {
    return collectPages((pageToken) => this.request(tasksPage, 'GET', tasksPath(listId), {
      baseUrl, query: { maxResults: 100, pageToken, showCompleted: true, showDeleted: true, showHidden: true, showAssigned: false },
    }));
  }

  insertTask(listId: string, fields: GoogleTaskFields): Promise<GoogleTaskResource> {
    return this.request(taskResource, 'POST', tasksPath(listId), {
      baseUrl, body: taskBody(fields), query: { parent: fields.parentId ?? undefined }, singleAttempt: true,
    });
  }

  patchTask(listId: string, remoteId: string, fields: Partial<GoogleTaskFields>, etag?: string): Promise<GoogleTaskResource> {
    return this.request(taskResource, 'PATCH', tasksPath(listId, remoteId), {
      baseUrl, body: taskBody(fields), ifMatch: etag,
    });
  }

  moveTask(listId: string, remoteId: string, parentId: string | null, etag?: string): Promise<GoogleTaskResource> {
    return this.request(taskResource, 'POST', `${tasksPath(listId, remoteId)}/move`, {
      baseUrl, query: { parent: parentId ?? undefined }, ifMatch: etag, singleAttempt: true,
    });
  }

  getTask(listId: string, remoteId: string): Promise<GoogleTaskResource> {
    return this.request(taskResource, 'GET', tasksPath(listId, remoteId), { baseUrl });
  }

  async deleteTask(listId: string, remoteId: string, etag?: string): Promise<void> {
    await this.request(empty, 'DELETE', tasksPath(listId, remoteId), { baseUrl, ifMatch: etag });
  }
}
