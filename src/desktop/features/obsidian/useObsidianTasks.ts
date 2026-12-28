import { useCallback, useEffect, useRef } from 'react';
import type { useWorkspaceData } from '../../hooks/useWorkspaceData';
import { obsidianService, mergeImportedTasks, taskIdFromFileName } from '../../services/obsidian';

export function useObsidianTasks({
  dataRef, isLoaded, updateAndPersistData,
}: Pick<ReturnType<typeof useWorkspaceData>, 'dataRef' | 'isLoaded' | 'updateAndPersistData'>) {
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

  const syncToObsidianIfEnabled = useCallback(
    () => {
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        const cfg = dataRef.current.settings.obsidian;
        if (!cfg?.enabled || !cfg.autoSync || !cfg.vaultPath) return;
        obsidianService
          .syncTasks(dataRef.current.tasks, dataRef.current.modes, cfg)
          .then(result => {
            if (result.success) handleObsidianSynced();
          })
          .catch((err) => {
            console.warn('Auto-sync to Obsidian notice:', err);
          });
      }, 900);
    },
    [dataRef, handleObsidianSynced]
  );

  // Two-way import: whenever a note under Control/Tasks changes on disk,
  // read everything back and reconcile. The file wins; the app never
  // re-exports here (the files are already the newer state).
  const handleObsidianTasksChanged = useCallback(async () => {
    const cfg = dataRef.current.settings.obsidian;
    if (!cfg?.enabled || !cfg.vaultPath) return;
    if (obsidianService.isSyncing()) return;
    try {
      const res = await obsidianService.readTasks(cfg);
      if (!res.success) return;
      // The note of a deleted task may wait for its move, for example after a restart.
      const deleted = new Set(dataRef.current.obsidianNoteArchive ?? []);
      const merged = mergeImportedTasks(
        dataRef.current.tasks,
        res.tasks.filter(file => !deleted.has(file.id || taskIdFromFileName(file.fileName))),
        obsidianService.getLastExportedIds(),
        dataRef.current.modes
      );
      if (merged.changed) {
        updateAndPersistData((prev) => ({ ...prev, tasks: merged.tasks }));
        // Hand-made notes without an id get one written by a single export.
        if (merged.needsIdBackfill) syncToObsidianIfEnabled();
      }
    } catch (err) {
      console.warn('Obsidian tasks import failed:', err);
    }
  }, [dataRef, updateAndPersistData, syncToObsidianIfEnabled]);

  useEffect(() => {
    if (!window.controlAPI?.onTasksFileChanged) return;
    return window.controlAPI.onTasksFileChanged(() => {
      void handleObsidianTasksChanged();
    });
  }, [handleObsidianTasksChanged]);

  // Reconcile once after boot so edits made while the app was closed land too.
  useEffect(() => {
    if (!isLoaded) return;
    void handleObsidianTasksChanged();
    if (dataRef.current.obsidianNoteArchive?.length) syncToObsidianIfEnabled();
  }, [dataRef, isLoaded, handleObsidianTasksChanged, syncToObsidianIfEnabled]);

  return { handleObsidianSynced, syncToObsidianIfEnabled };
}
