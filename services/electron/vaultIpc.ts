import type { BrowserWindow } from 'electron';
import type { ObsidianConfig, TaskItem, StudyMode, Note, NoteFolder } from '../../src/desktop/types';
import { obsidianManager } from './obsidian';
import { plannerMarkdown } from './plannerMarkdown';
import { canUseVault } from './safeFiles';
import { validatedHandle } from './validatedIpc';

export function registerVaultIpc(
  getWindow: () => BrowserWindow | null,
  send: (channel: string, payload?: unknown) => void,
  /** Vault files and tasks stay untouched while recovered data is unconfirmed. */
  paused: () => boolean,
) {
  const waiting = 'Obsidian sync is paused until you check the recovered data.';
  const ensureTasksWatch = (config: ObsidianConfig | undefined) => {
    if (config?.enabled && canUseVault(config.vaultPath)) {
      obsidianManager.ensureWatching(config, () => send('control:tasksFileChanged'));
    } else {
      obsidianManager.stopWatching();
    }
  };

  const ensurePlannerWatch = (vaultPath: string) => {
    plannerMarkdown.ensureWatching(vaultPath, payload => send('control:plannerFileChanged', payload));
  };

  validatedHandle('control:selectDirectory', async () => {
    return await obsidianManager.selectDirectory(getWindow());
  });

  validatedHandle(
    'control:syncToObsidian',
    async (tasks: TaskItem[], modes: StudyMode[], config: ObsidianConfig, deletedIds?: string[]) => {
      if (paused()) return { success: false, error: waiting, syncedCount: 0, createdCount: 0, updatedCount: 0, folder: '' };
      const result = await obsidianManager.syncTasks(tasks, modes, config, deletedIds);
      ensureTasksWatch(config);
      return result;
    }
  );

  validatedHandle('control:tasksMdRead', async (config: ObsidianConfig) => {
    if (paused()) return { success: false, error: waiting, folder: '', tasks: [] };
    ensureTasksWatch(config);
    return await obsidianManager.readTasks(config);
  });

  validatedHandle(
    'control:syncNotesToObsidian',
    async (notes: Note[], folders: NoteFolder[], config: ObsidianConfig) => {
      if (paused()) return { success: false, error: waiting, syncedCount: 0, createdCount: 0, updatedCount: 0, folder: '' };
      return await obsidianManager.syncNotes(
        notes, folders,
        config
      );
    }
  );

  // The contract itself checks the folder, so an unusable one answers false.
  validatedHandle('control:vaultReady', async (_vaultPath: string) => true);

  validatedHandle('control:openPath', async (targetPath: string) => {
    return await obsidianManager.openPath(targetPath);
  });

  validatedHandle('control:plannerMdStatus', async (vaultPath: string) => {
    if (vaultPath) ensurePlannerWatch(vaultPath);
    return plannerMarkdown.getStatus(vaultPath);
  });

  validatedHandle('control:plannerMdListTemplates', async (vaultPath: string) => {
    if (!vaultPath) return [];
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.listTemplates(vaultPath);
  });

  validatedHandle('control:plannerMdReadDay', async (vaultPath: string, date: string) => {
    if (!vaultPath) return null;
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.readDay(vaultPath, date);
  });

  validatedHandle(
    'control:plannerMdApplyTemplate',
    async (vaultPath: string, templateName: string, date: string, variables: Record<string, string>) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.applyTemplate(vaultPath, templateName, date, variables || {});
    }
  );

  validatedHandle(
    'control:plannerMdCreateTemplate',
    async (vaultPath: string, name: string, content: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.createTemplate(vaultPath, name, content);
    }
  );

  validatedHandle(
    'control:plannerMdSaveDayAsTemplate',
    async (vaultPath: string, date: string, name: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.saveDayAsTemplate(vaultPath, date, name);
    }
  );

  validatedHandle(
    'control:plannerMdDuplicateTemplate',
    async (vaultPath: string, name: string, newName: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.duplicateTemplate(vaultPath, name, newName);
    }
  );

  validatedHandle('control:plannerMdDeleteTemplate', async (vaultPath: string, name: string) => {
    if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.deleteTemplate(vaultPath, name);
  });

  validatedHandle(
    'control:plannerMdWriteTemplate',
    async (vaultPath: string, name: string, content: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.writeTemplate(vaultPath, name, content);
    }
  );

  validatedHandle(
    'control:plannerMdToggleTask',
    async (vaultPath: string, date: string, taskIndex: number, completed: boolean) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      return plannerMarkdown.toggleTask(vaultPath, date, taskIndex, completed);
    }
  );

  validatedHandle(
    'control:plannerMdUpdateTaskTitle',
    async (vaultPath: string, date: string, taskIndex: number, title: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      return plannerMarkdown.updateTaskTitle(vaultPath, date, taskIndex, title);
    }
  );

  validatedHandle('control:plannerMdOpenFile', async (filePath: string) => {
    return await obsidianManager.openPath(filePath);
  });

  validatedHandle('control:plannerMdReadTemplate', async (vaultPath: string, templateName: string) => {
    if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.readTemplate(vaultPath, templateName);
  });

  validatedHandle(
    'control:plannerMdUpdateDaySchedule',
    async (vaultPath: string, date: string, sectionBody: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.updateDaySchedule(vaultPath, date, sectionBody);
    }
  );

  return (config: ObsidianConfig | undefined) => {
    try {
      ensureTasksWatch(config);
      if (config?.vaultPath && canUseVault(config.vaultPath)) {
        ensurePlannerWatch(config.vaultPath);
      } else {
        plannerMarkdown.stopWatching();
      }
    } catch (error) {
      obsidianManager.stopWatching();
      plannerMarkdown.stopWatching();
      console.warn('Could not watch the Obsidian vault:', error);
    }
  };
}
