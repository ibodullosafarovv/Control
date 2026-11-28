import { randomUUID } from 'node:crypto';
import { bool, date, isRecord, list, optional, shape, str, stringOf } from '../validation';
import { GoogleApiError, GoogleCalendarApi, parseRetryAfter, type GoogleApiOptions } from './api';

const scheduledTime = stringOf(8, /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
const taskResource = shape({
  id: stringOf(512, /^[!-~]+$/),
  link: optional(str),
  title: optional(str),
  description: optional(str),
  scheduledDate: optional((value): value is string => value === '' || date(value)),
  scheduledTime: optional((value): value is string => value === '' || scheduledTime(value)),
  timeZone: optional(str),
  deleted: optional(bool),
}, true);
const tasksPage = shape({ tasks: optional(list(taskResource, 100)), nextPageToken: optional(str) }, true);
export type TimedTaskResource = typeof taskResource extends (value: unknown) => value is infer T ? T : never;

const protocol = '2026-07-28';
// These tools are supported on Google's self-mode endpoint. Calls that
// require an interactive Google approval still fail closed.
const endpoint = 'https://tasksmcp.googleapis.com/mcp/v1self';

function parseResult(responseText: string, contentType: string, id: string): unknown {
  const payloads = contentType.includes('text/event-stream')
    ? responseText.split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/)
      .filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')).filter(Boolean)
    : [responseText];
  for (const payload of payloads) {
    const reply: unknown = JSON.parse(payload);
    if (!isRecord(reply) || reply.jsonrpc !== '2.0' || reply.id !== id) continue;
    if (isRecord(reply.error) && reply.error.code === -32021) {
      throw new GoogleApiError('Google requires approval before syncing this task time.', 403, 'permanent');
    }
    const result = reply.result;
    if (!isRecord(result) || result.isError || (result.resultType && result.resultType !== 'complete')) {
      throw new Error('Google did not accept the task-time request.');
    }
    if (result.structuredContent !== undefined) return result.structuredContent;
    const content = result.content;
    if (Array.isArray(content) && content.length === 1 && isRecord(content[0]) &&
        content[0].type === 'text' && typeof content[0].text === 'string') return JSON.parse(content[0].text);
  }
  throw new Error('Invalid Google task-time response.');
}

/** Fixed-purpose MCP transport sharing the existing Google token refresh logic. */
export class GoogleTaskTimesApi extends GoogleCalendarApi {
  private readonly fetchTimes: typeof fetch;

  constructor(options: GoogleApiOptions) {
    super(options);
    this.fetchTimes = options.fetchFn ?? fetch;
  }

  private async call(tool: 'list_tasks' | 'update_task', args: Record<string, unknown>): Promise<unknown> {
    const id = randomUUID();
    const body = JSON.stringify({
      jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: tool, arguments: args, _meta: {
        'io.modelcontextprotocol/protocolVersion': protocol,
        'io.modelcontextprotocol/clientInfo': { name: 'Control', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {},
      } },
    });
    const send = async () => {
      const token = await this.getAccessToken();
      if (!token) throw new GoogleApiError('Reconnect Google task times.', 401, 'auth');
      return this.fetchTimes(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': protocol },
      });
    };
    let response = await send();
    if (response.status === 401 && await this.refreshOnce()) {
      await response.body?.cancel();
      response = await send();
    }
    if (!response.ok) {
      const status = response.status;
      if (status === 400 || status === 403) {
        const payload: unknown = await response.json().catch(() => null);
        const error = isRecord(payload) && isRecord(payload.error) ? payload.error : undefined;
        if (Array.isArray(error?.details) && error.details.some(detail => isRecord(detail) &&
            detail.domain === 'googleapis.com' && detail.reason === 'SERVICE_DISABLED')) {
          throw new GoogleApiError('Enable the Google Tasks MCP API in the project for your task-time OAuth client.', status, 'permanent');
        }
        if (error?.code === -32021) {
          throw new GoogleApiError('Google requires approval before accessing these task times.', status, 'permanent');
        }
        if (status === 403) {
          throw new GoogleApiError('Google denied task-time access. Check that your Desktop OAuth client is enabled for AI-powered agents and that this account has access.', status, 'auth');
        }
        const message = typeof error?.message === 'string' ? error.message : '';
        if (/protocol.?version/i.test(message)) {
          throw new GoogleApiError('Google rejected the protocol version for the task-time request (HTTP 400).', status, 'permanent');
        }
        if (/ai.powered agent|agent.enabled|oauth client/i.test(message)) {
          throw new GoogleApiError('Google rejected the task-time OAuth client (HTTP 400). Check that it is enabled for AI-powered agents.', status, 'permanent');
        }
        const reason = error?.status === 'INVALID_ARGUMENT' ? 'INVALID_ARGUMENT' : error?.code === -32602 ? 'invalid parameters' : undefined;
        throw new GoogleApiError(`Google rejected the ${tool} task-time request (HTTP 400${reason ? `, ${reason}` : ''}).`, status, 'permanent');
      }
      await response.body?.cancel();
      throw new GoogleApiError(`Google task-time request failed (HTTP ${status}).`, status,
        status === 401 ? 'auth' : status === 429 ? 'rate_limit' : 'transient',
        parseRetryAfter(response.headers.get('retry-after')));
    }
    return parseResult(await response.text(), response.headers.get('Content-Type') ?? '', id);
  }

  async checkAccess(): Promise<void> {
    const result = await this.call('list_tasks', { filter: { state: 'ALL' }, pageSize: 1 });
    if (!tasksPage(result)) throw new GoogleApiError('Google sign-in succeeded, but Control received an invalid task-time list.', 200, 'permanent');
  }

  async listTimedTasks(): Promise<TimedTaskResource[]> {
    const tasks: TimedTaskResource[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    do {
      const result = await this.call('list_tasks', { filter: { state: 'ALL' }, pageSize: 100, pageToken });
      if (!tasksPage(result)) throw new Error('Invalid Google task-time list.');
      tasks.push(...(result.tasks ?? []));
      pageToken = result.nextPageToken;
      if (pageToken && (seen.has(pageToken) || seen.size >= 1000)) throw new Error('Invalid Google task-time pagination.');
      if (pageToken) seen.add(pageToken);
    } while (pageToken);
    return tasks;
  }

  async updateTime(id: string, time: string | null, timeZone: string): Promise<TimedTaskResource> {
    const result = await this.call('update_task', { taskId: id, scheduledTime: time ? `${time}:00` : '', timeZone });
    if (!taskResource(result) || result.id !== id) throw new Error('Invalid updated Google task time.');
    return result;
  }
}
