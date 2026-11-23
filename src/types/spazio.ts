import type { ActiveSessionState, TaskItem } from './index';

export type SpazioDataChange = { tasks: TaskItem[] } | { activeSession: ActiveSessionState };

export interface SpazioRequest {
  version: 1;
  action: 'list' | 'candidates' | 'create' | 'link' | 'rename' | 'complete' | 'unlink' | 'delete' | 'open' | 'focus';
  projectId: string;
  taskId?: string;
  revision?: string;
  title?: string;
  completed?: boolean;
  modeId?: string;
  query?: string;
}

export interface SpazioTask {
  id: string;
  title: string;
  completed: boolean;
  revision: string;
  modeId?: string;
}

export interface SpazioReply {
  version: 1;
  ok: boolean;
  error?: string;
  tasks?: SpazioTask[];
  modes?: { id: string; name: string }[];
}

export interface SpazioDispatch {
  id: string;
  deadline: number;
  request: SpazioRequest;
}
