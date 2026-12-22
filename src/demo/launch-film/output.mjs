import { resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../..');
const workspace = resolve(repo, process.env.CONTROL_WORKSPACE_DIR ?? '../Control-Workspace');
export const filmOutput = resolve(workspace, 'marketing/launch-film');
