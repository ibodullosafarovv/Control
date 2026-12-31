import { tr } from '../language';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveSessionState, ControlAppData } from '../types';
import type { SpazioDataChange } from '../types/spazio';
import { INITIAL_APP_DATA } from '../services/defaultData';
import { applyMutationsToData, googleSync, useGoogleSyncStatus } from '../services/googleSync';
import { applyGoogleTaskChanges } from '../services/googleTaskData';
import { plannerMd } from '../services/plannerMarkdown';
import { storage, WorkspaceLoadError } from '../services/storage';
import type { StoreHealth } from '../types/storeHealth';
import { recoverWorkspace } from '../features/session/recoverWorkspace';

export function useWorkspaceData(restoreSession: (session: ActiveSessionState) => void) {
  const [data, setData] = useState<ControlAppData>(INITIAL_APP_DATA);
  const dataRef = useRef(data);
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadFailure, setLoadFailure] = useState<StoreHealth | null>(null);
  const [loadCount, setLoadCount] = useState(0);

  const publishData = useCallback((next: ControlAppData) => {
    dataRef.current = next;
    setData(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void storage.loadData().then(stored => {
      if (cancelled) return;
      const recovered = recoverWorkspace(stored, Date.now());
      plannerMd.setVaultPath(recovered.settings.obsidian?.vaultPath || '');
      publishData(recovered);
      if (recovered.activeSession) restoreSession(recovered.activeSession);
      if (recovered !== stored) void storage.saveData(recovered);
      if (recovered.activeSession?.isPaused && !stored.activeSession?.isPaused) {
        void window.controlAPI?.sendNotification?.(
          tr("Session paused"), tr("Control was closed, so that time was not counted. Resume when you are ready.")
        ).catch(() => undefined);
      }
      setLoadFailure(null);
      setIsLoaded(true);
    }).catch(error => {
      if (cancelled) return;
      console.error('The workspace could not be opened:', error);
      setLoadFailure(error instanceof WorkspaceLoadError ? error.health : { outcome: 'failed', failure: 'unreadable', earlierFile: false });
    });
    return () => { cancelled = true; };
  }, [publishData, restoreSession, loadCount]);

  /** Read the workspace again after a retry or a restored copy. */
  const reloadWorkspace = useCallback(() => {
    setIsLoaded(false);
    setLoadCount(count => count + 1);
  }, []);

  const updateAndPersistData = useCallback(
    (updater: ControlAppData | ((prev: ControlAppData) => ControlAppData)) => {
      const next = typeof updater === 'function' ? updater(dataRef.current) : updater;
      if (next === dataRef.current) return;
      const previous = dataRef.current;
      const durable = next.googleTaskDeletions !== previous.googleTaskDeletions ||
        next.googleTaskCalendarDeletions !== previous.googleTaskCalendarDeletions ||
        (next.tasks !== previous.tasks && next.tasks.some(task => task.googleTask));
      publishData(next);
      void storage.saveData(next, durable);
    },
    [publishData]
  );

  useEffect(() => {
    const save = () => storage.saveBeforeClosing(dataRef.current);
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, []);

  const commitWorkspaceUpdate = useCallback((update: (previous: ControlAppData) => ControlAppData) => {
    const next = update(dataRef.current);
    if (!storage.commitWorkspace(next)) return false;
    publishData(next);
    return true;
  }, [publishData]);

  const restoreWorkspace = useCallback((next: ControlAppData) => {
    if (!storage.restoreBackup(next, true)) return false;
    plannerMd.setVaultPath(next.settings.obsidian?.vaultPath || '');
    publishData(next);
    return true;
  }, [publishData]);

  const commitSpazioData = useCallback((change: SpazioDataChange) => {
    const next = { ...dataRef.current, ...change };
    if (!storage.saveSpazioData(change)) return false;
    publishData(next);
    return true;
  }, [publishData]);

  const googleStatus = useGoogleSyncStatus();

  useEffect(() => {
    const api = window.controlAPI?.googleCalendar;
    if (!api || !isLoaded) return;

    const stopInit = googleSync.init();

    // Main process asks the renderer to fold remote changes into app data.
    // The sync engine only advances its sync token after this resolves.
    const stopApply = googleSync.registerApplyHandler((mutations) => storage.afterPendingSaves(() => {
      const previous = dataRef.current;
      const tasksApplied = applyGoogleTaskChanges(previous, mutations);
      if (!tasksApplied) return { success: false, error: tr("Tasks changed while syncing. Control will retry.") };
      const next = applyMutationsToData(tasksApplied, mutations);
      if (next !== previous) {
        if (!storage.saveGoogleData(next, mutations.requestId)) return { success: false, error: tr("Could not save incoming Google changes.") };
        publishData(next);
      }
      return { success: true };
    }));

    const handleOnline = () => {
      api.notifyOnline().catch(() => undefined);
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
      stopApply();
      stopInit();
    };
  }, [isLoaded, publishData]);

  const connected = googleStatus.available && googleStatus.connected;
  useEffect(() => {
    if (!isLoaded) return;
    updateAndPersistData(prev => prev.settings.googleCalendar.connected === connected ? prev : {
      ...prev,
      settings: {
        ...prev.settings,
        googleCalendar: { ...prev.settings.googleCalendar, connected },
      },
    });
  }, [connected, isLoaded, updateAndPersistData]);

  return { data, dataRef, isLoaded, loadFailure, reloadWorkspace, updateAndPersistData, commitWorkspaceUpdate, restoreWorkspace, commitSpazioData, googleStatus };
}
