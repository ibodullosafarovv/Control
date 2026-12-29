import { TaskItem, StudyMode, ObsidianConfig, ObsidianSyncResult, TasksMdReadResult, ObsidianTaskFile } from '../types';
import { isGoogleTask } from './googleDataScope';

// Ids whose individual notes the last successful export expects on disk.
// Used to tell "file deleted in Obsidian" (propagate) apart from "file never
// exported" (keep the task).
let lastExportedIds: string[] = [];
// They say nothing about another folder, whose missing notes were never there.
let lastExportedFolder = '';
let syncing = false;

/**
 * Mirror of the main-process folder resolver — keep in sync with
 * resolveTasksFolder in electron/obsidian.ts.
 */
export function resolveTasksFolder(config: ObsidianConfig): string {
  const vault = (config.vaultPath || '').trim().replace(/[\\/]+$/, '');
  if (!vault) return '';
  const rawLeaf = (config.folderName || '').trim();
  const leaf = !rawLeaf || rawLeaf === 'Control Tasks' ? 'Tasks' : rawLeaf;
  const separator = /^[A-Za-z]:[\\/]/.test(vault) ? '\\' : '/';
  const base = vault.split(/[\\/]/).pop() || '';
  if (base === leaf) return vault;
  return [vault, 'Control', leaf].join(separator);
}

/**
 * Stable task id derived from a note's filename (hand-made notes without
 * frontmatter id). Keep in sync with taskIdFromFileName in electron/obsidian.ts.
 */
export function taskIdFromFileName(fileName: string): string {
  const slug = fileName
    .replace(/\.md$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  let h = 5381;
  for (let i = 0; i < fileName.length; i++) {
    h = ((h << 5) + h + fileName.charCodeAt(i)) >>> 0;
  }
  return `task-md-${slug || 'note'}-${h.toString(36)}`;
}

export interface TaskMergeResult {
  tasks: TaskItem[];
  changed: boolean;
  /** True when an imported note has no frontmatter id yet — trigger one export so the app writes its id in. */
  needsIdBackfill: boolean;
  /** Tasks whose note was deleted in Obsidian. */
  removedIds: string[];
}

/**
 * Reconcile the app's task list with notes parsed from the vault.
 * A note edited in Obsidian wins for title/completion/timestamps, while a note
 * nobody touched since the last sync never overwrites newer work in the app; a task is removed only when its note disappeared after we know we
 * had exported it (expectedIds) and every note could be read (complete).
 */
export function mergeImportedTasks(
  current: TaskItem[],
  imported: ObsidianTaskFile[],
  expectedIds: string[],
  modes: StudyMode[],
  complete = true,
): TaskMergeResult {
  const expected = new Set(expectedIds);
  const modeByName = new Map(modes.map((m) => [m.name, m]));
  const next: TaskItem[] = current.map((t) => ({ ...t }));
  const byId = new Map(next.map((t) => [t.id, t]));
  const importedIds = new Set<string>();
  let changed = false;
  let needsIdBackfill = false;

  for (const file of imported) {
    if (!file.id) needsIdBackfill = true;
    const id = file.id || taskIdFromFileName(file.fileName);
    importedIds.add(id);

    const modeId = file.modeName ? modeByName.get(file.modeName)?.id : undefined;
    const existing = byId.get(id);

    // A known exported note may still be on disk between a local deletion and
    // the next export. Importing that same ID would undo the deletion.
    if (existing?.googleTask || (!existing && (expected.has(id) || id.startsWith('gtask-')))) continue;
    if (existing) {
      if (file.unchanged) continue;
      const completedAt = file.completed
        ? file.completedAt || existing.completedAt || new Date().toISOString()
        : undefined;
      const nextMode = modeId !== undefined ? modeId : existing.modeId;
      const nextOrder = file.order !== undefined ? file.order : existing.order;
      if (
        existing.title !== file.title ||
        existing.completed !== file.completed ||
        (existing.completedAt || undefined) !== (completedAt || undefined) ||
        (existing.modeId || undefined) !== (nextMode || undefined) ||
        existing.order !== nextOrder
      ) {
        existing.title = file.title;
        existing.completed = file.completed;
        existing.completedAt = completedAt;
        existing.modeId = nextMode;
        existing.order = nextOrder;
        changed = true;
      }
    } else {
      const maxOrder = next.reduce((acc, t) => Math.max(acc, t.order ?? 0), -1);
      const task: TaskItem = {
        id,
        title: file.title,
        completed: file.completed,
        order: file.order !== undefined ? file.order : maxOrder + 1,
        modeId,
        createdAt: file.createdAt || new Date().toISOString(),
        completedAt: file.completed ? file.completedAt || new Date().toISOString() : undefined,
      };
      byId.set(id, task);
      next.push(task);
      changed = true;
    }
  }

  // Deletions: only when we previously exported the file and it is now gone.
  const removedIds = complete
    ? next.filter((t) => !t.googleTask && expected.has(t.id) && !importedIds.has(t.id)).map((t) => t.id) : [];
  const removed = new Set(removedIds);

  return { tasks: next.filter((t) => !removed.has(t.id)), changed: changed || removed.size > 0, needsIdBackfill, removedIds };
}

export class ObsidianService {
  async selectDirectory(): Promise<{ canceled: boolean; filePaths: string[] }> {
    if (window.controlAPI?.selectDirectory) {
      return await window.controlAPI.selectDirectory();
    }
    return { canceled: true, filePaths: [] };
  }

  /** Whether Control may use the folder now. Outside the desktop app there is nothing to check. */
  async vaultReady(vaultPath: string): Promise<boolean> {
    return window.controlAPI?.vaultReady ? window.controlAPI.vaultReady(vaultPath) : true;
  }

  private folderChosen: (() => void) | null = null;
  onFolderChosen(listener: () => void): () => void {
    this.folderChosen = listener;
    return () => { if (this.folderChosen === listener) this.folderChosen = null; };
  }
  /** Call once the chosen folder is in the settings. */
  announceFolder(): void { this.folderChosen?.(); }

  private archive: { pending: () => string[]; done: (ids: string[]) => void } | null = null;

  /** Every sync, automatic or manual, also archives the notes of deleted tasks. */
  connectArchive(archive: { pending: () => string[]; done: (ids: string[]) => void }): void {
    this.archive = archive;
  }

  isSyncing(): boolean {
    return syncing;
  }

  getLastExportedIds(folder: string): string[] {
    return folder === lastExportedFolder ? lastExportedIds : [];
  }

  async syncTasks(
    tasks: TaskItem[],
    modes: StudyMode[],
    config: ObsidianConfig
  ): Promise<ObsidianSyncResult> {
    if (window.controlAPI?.syncTasksToObsidian) {
      syncing = true;
      try {
        const res = await window.controlAPI.syncTasksToObsidian(tasks.filter(task => !isGoogleTask(task)), modes, config, this.archive?.pending() ?? []);
        if (res.archivedIds?.length) this.archive?.done(res.archivedIds);
        if (res.success) lastExportedFolder = res.folder;
        if (res.success && config.syncFormat !== 'consolidated') {
          lastExportedIds = res.fileIds || [];
        } else if (res.success) {
          lastExportedIds = [];
        }
        return res;
      } finally {
        syncing = false;
      }
    }
    return {
      success: false,
      syncedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      folder: config.vaultPath,
      error: 'Electron API is not available in browser mode.',
    };
  }

  async readTasks(config: ObsidianConfig): Promise<TasksMdReadResult> {
    if (window.controlAPI?.readTasksFromObsidian) {
      return await window.controlAPI.readTasksFromObsidian(config);
    }
    return { success: false, folder: '', tasks: [], error: 'Electron API is not available in browser mode.' };
  }

  async openFolder(folderPath: string): Promise<{ success: boolean; error?: string }> {
    if (window.controlAPI?.openPath) {
      return await window.controlAPI.openPath(folderPath);
    }
    return { success: false, error: 'Electron API is not available in browser mode.' };
  }
}

export const obsidianService = new ObsidianService();
