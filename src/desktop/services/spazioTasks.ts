import { tr } from '../language';
import type { ControlAppData, TaskItem } from '../types';
import type { SpazioReply, SpazioRequest, SpazioTask } from '../types/spazio';
import { googleTaskFilter } from './googleDataScope';

const revisions = new WeakMap<TaskItem, string>();
export function spazioRevision(task: TaskItem): string {
  let revision = revisions.get(task);
  if (!revision) {
    revision = crypto.randomUUID();
    revisions.set(task, revision);
  }
  return revision;
}

export const spazioSuccess = (): SpazioReply => ({ version: 1, ok: true });
export const spazioFailure = (error: string): SpazioReply => ({ version: 1, ok: false, error });

function summary(task: TaskItem): SpazioTask {
  return {
    id: task.id, title: task.title.slice(0, 1000), completed: task.completed,
    revision: spazioRevision(task), modeId: task.modeId || undefined,
  };
}

export function spazioTaskList(data: ControlAppData, request: SpazioRequest): SpazioReply {
  const query = (request.query || '').trim().toLowerCase();
  // Google-derived tasks are never shared with Spazio, even if linked earlier.
  const fromGoogle = googleTaskFilter(data);
  const tasks = request.action === 'candidates'
    ? data.tasks.filter(task => !task.spazioProjectId && !fromGoogle(task) && task.source !== 'calendar' &&
        (task.title.toLowerCase().includes(query) || task.id.toLowerCase().includes(query))).slice(0, 75)
    : data.tasks.filter(task => task.spazioProjectId === request.projectId && !fromGoogle(task));
  return {
    ...spazioSuccess(),
    tasks: tasks.map(summary),
    modes: data.modes.map(mode => ({ id: mode.id, name: mode.name.slice(0, 1000) })),
  };
}

export function mutateSpazioTasks(data: ControlAppData, request: SpazioRequest): {
  reply: SpazioReply;
  tasks?: TaskItem[];
} {
  const reject = (message: string) => ({ reply: spazioFailure(message) });
  const task = data.tasks.find(item => item.id === request.taskId);
  if (request.action === 'create') {
    if (task) {
      return task.spazioProjectId === request.projectId
        ? { reply: spazioSuccess() }
        : reject('This task ID is already in use. Refresh before trying again.');
    }
    if (!request.taskId || !request.title) return reject('A task ID and title are required.');
    if (request.modeId && !data.modes.some(mode => mode.id === request.modeId)) {
      return reject('The selected Control mode no longer exists.');
    }
    return {
      reply: spazioSuccess(),
      tasks: [...data.tasks, {
        id: request.taskId, title: request.title.trim(), completed: false,
        order: data.tasks.reduce((last, item) => Math.max(last, item.order), -1) + 1,
        createdAt: new Date().toISOString(), source: 'manual',
        modeId: request.modeId, spazioProjectId: request.projectId,
      }],
    };
  }
  if (!task || (request.action !== 'link' && task.spazioProjectId !== request.projectId)) {
    return reject('This task is no longer linked to this project. Refresh the task list.');
  }
  if (googleTaskFilter(data)(task) && request.action !== 'unlink') {
    return reject(tr("This task syncs with Google, so it is not available in Spazio."));
  }
  if (request.action === 'link' && (task.spazioProjectId || task.googleTask || task.source === 'calendar')) {
    return reject('This task cannot be linked. It may already belong to another project.');
  }
  if (spazioRevision(task) !== request.revision) return reject('The task changed in Control. Refresh and review it before retrying.');

  if (request.action === 'delete') {
    if (data.activeSession?.taskIds.includes(task.id) ||
        Object.values(data.plans).some(plan => plan.blocks.some(block => block.taskId === task.id))) {
      return reject('This task is used by a focus session or plan. Remove the link instead.');
    }
    return { reply: spazioSuccess(), tasks: data.tasks.filter(item => item.id !== task.id) };
  }
  const updated = { ...task };
  switch (request.action) {
    case 'link': updated.spazioProjectId = request.projectId; break;
    case 'unlink': delete updated.spazioProjectId; break;
    case 'rename': updated.title = request.title!.trim(); break;
    case 'complete':
      updated.completed = request.completed!;
      updated.completedAt = updated.completed ? (task.completedAt || new Date().toISOString()) : undefined;
      break;
    default: return reject('Unsupported task action.');
  }
  return { reply: spazioSuccess(), tasks: data.tasks.map(item => item === task ? updated : item) };
}
