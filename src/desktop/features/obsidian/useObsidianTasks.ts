import { tr } from '../../language';
import { useCallback, useEffect, useRef } from 'react';
import type { useWorkspaceData } from '../../hooks/useWorkspaceData';
import { obsidianService } from '../../services/obsidian';
import { stripDateSuffix } from '../../services/taskTitles';
import { undoChange } from '../../services/undo';
import { applyImport } from './applyImport';

export function useObsidianTasks(
  { dataRef, isLoaded, updateAndPersistData, googleStatus }:
    Pick<ReturnType<typeof useWorkspaceData>, 'dataRef' | 'isLoaded' | 'updateAndPersistData' | 'googleStatus'>,
  onNotice: (message: string, onUndo?: () => void) => void,
) {
  // Debounced so rapid changes (reorder bursts, StrictMode double-invoke)
  // coalesce into one export. Always reads the latest state at fire time.
  const syncTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);
  const handleObsidianSynced = useCallback(() => {
    updateAndPersistData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        obsidian: prev.settings.obsidian
          ? { ...prev.settings.obsidian, lastSyncedAt: new Date().toISOString() }
          : prev.settings.obsidian,
      },
    }));
  }, [updateAndPersistData]);

  useEffect(() => obsidianService.connectArchive({
    pending: () => dataRef.current.obsidianNoteArchive ?? [],
    done: ids => {
      const archived = new Set(ids);
      updateAndPersistData(prev => prev.obsidianNoteArchive?.some(id => archived.has(id))
        ? { ...prev, obsidianNoteArchive: prev.obsidianNoteArchive.filter(id => !archived.has(id)) } : prev);
    },
  }), [dataRef, updateAndPersistData]);

  // Two-way import: read every note back and reconcile. Returns true when
  // hand-made notes still need an id, which one export writes in.
  const importedRef = useRef(false);
  const exportRef = useRef(() => {});
  // A ref, so that a Google status change does not start the reconciliation again.
  const calendarAccountRef = useRef(googleStatus.calendarAccountId);
  useEffect(() => { calendarAccountRef.current = googleStatus.calendarAccountId; }, [googleStatus.calendarAccountId]);
  const importNotes = useCallback(async (): Promise<boolean> => {
    const cfg = dataRef.current.settings.obsidian;
    if (!cfg?.enabled || !cfg.vaultPath) return false;
    if (obsidianService.isSyncing()) return false;
    try {
      const res = await obsidianService.readTasks(cfg);
      if (!res.success) return false;
      importedRef.current = true;
      const before = dataRef.current;
      const result = applyImport(before, res, obsidianService.getLastExportedIds(res.folder), calendarAccountRef.current);
      updateAndPersistData(result.data);
      if (result.removed.length) {
        const [first] = result.removed;
        onNotice(result.removed.length === 1
          ? `Deleted “${stripDateSuffix(first.title)}”, because its note was deleted in Obsidian`
          : `Deleted ${result.removed.length} tasks, because their notes were deleted in Obsidian`, () => {
          // Only the deletions come back. Edits made in the notes stay.
          const removed = new Set(result.removed.map(task => task.id));
          const kept = new Set(Object.values(result.data.plans).flatMap(plan => plan.blocks.map(block => block.id)));
          const without = {
            ...before, googleTaskDeletions: result.data.googleTaskDeletions, googleTaskCalendarDeletions: result.data.googleTaskCalendarDeletions,
            tasks: before.tasks.filter(task => !removed.has(task.id)),
            plans: Object.fromEntries(Object.entries(before.plans).map(([day, plan]) => [day, { ...plan, blocks: plan.blocks.filter(block => kept.has(block.id)) }])),
          };
          updateAndPersistData(prev => undoChange(prev, before, without, { calendarAccountId: calendarAccountRef.current }).data);
          exportRef.current();
        });
      }
      return result.needsIdBackfill;
    } catch (err) {
      console.warn('Obsidian tasks import failed:', err);
      return false;
    }
  }, [dataRef, onNotice, updateAndPersistData]);

  const syncToObsidianIfEnabled = useCallback(
    () => {
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      syncTimerRef.current = window.setTimeout(async () => {
        syncTimerRef.current = null;
        const enabled = () => {
          const cfg = dataRef.current.settings.obsidian;
          return cfg?.enabled && cfg.autoSync && cfg.vaultPath ? cfg : null;
        };
        if (!enabled()) return;
        try {
          // Edits made while the folder was out of reach come in before anything is written over them.
          if (!importedRef.current) await importNotes();
          const cfg = enabled();
          if (!cfg || !importedRef.current) return;
          const result = await obsidianService.syncTasks(dataRef.current.tasks, dataRef.current.modes, cfg);
          if (result.success) handleObsidianSynced();
        } catch (err) {
          console.warn('Auto-sync to Obsidian notice:', err);
        }
      }, 900);
    },
    [dataRef, handleObsidianSynced, importNotes]
  );

  useEffect(() => { exportRef.current = syncToObsidianIfEnabled; }, [syncToObsidianIfEnabled]);

  const handleObsidianTasksChanged = useCallback(async () => {
    if (await importNotes()) syncToObsidianIfEnabled();
  }, [importNotes, syncToObsidianIfEnabled]);

  useEffect(() => {
    if (!window.controlAPI?.onTasksFileChanged) return;
    return window.controlAPI.onTasksFileChanged(() => {
      void handleObsidianTasksChanged();
    });
  }, [handleObsidianTasksChanged]);

  // Bring both sides together after boot and whenever a folder is chosen.
  const reconcile = useCallback(async () => {
    importedRef.current = false;
    await importNotes();
    syncToObsidianIfEnabled();
  }, [importNotes, syncToObsidianIfEnabled]);

  useEffect(() => obsidianService.onFolderChosen(() => void reconcile()), [reconcile]);

  useEffect(() => {
    if (!isLoaded) return;
    void reconcile();
    const cfg = dataRef.current.settings.obsidian;
    if (!cfg?.enabled || !cfg.vaultPath) return;
    void obsidianService.vaultReady(cfg.vaultPath).then(ready => {
      if (!ready) onNotice(tr("Obsidian sync is off because Control can’t open your vault. Choose it again in Settings."));
    });
  }, [dataRef, isLoaded, reconcile, onNotice]);

  return { handleObsidianSynced, syncToObsidianIfEnabled };
}
