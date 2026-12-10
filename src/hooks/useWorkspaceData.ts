import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveSessionState, ControlAppData } from '../types';
import type { SpazioDataChange } from '../types/spazio';
import { INITIAL_APP_DATA } from '../services/defaultData';
import { applyMutationsToData, googleSync, useGoogleSyncStatus } from '../services/googleSync';
import { applyGoogleTaskChanges } from '../services/googleTaskData';
import { plannerMd } from '../services/plannerMarkdown';
import { storage } from '../services/storage';
import { recoverWorkspace } from '../features/session/recoverWorkspace';

export function useWorkspaceData(restoreSession: (session: ActiveSessionState) => void) {
  const [data, setData] = useState<ControlAppData>(INITIAL_APP_DATA);
  const dataRef = useRef(data);
  const [isLoaded, setIsLoaded] = useState(false);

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
      setIsLoaded(true);
    });
    return () => { cancelled = true; };
  }, [publishData, restoreSession]);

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
      if (!tasksApplied) return { success: false, error: 'Tasks changed while syncing. Control will retry.' };
      const next = applyMutationsToData(tasksApplied, mutations);
      if (next !== previous) {
        if (!storage.saveGoogleData(next, mutations.requestId)) return { success: false, error: 'Could not save incoming Google changes.' };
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

  // Mirror connection flags into settings.googleCalendar so backups carry them.
  // lastSyncedAt is deliberately NOT mirrored: every sync updates it, which
  // would re-save on every status push and schedule syncs in a loop.
  useEffect(() => {
    if (!googleStatus.available || !googleStatus.connected) {
      const cur = dataRef.current.settings.googleCalendar;
      if (cur.connected) {
        updateAndPersistData((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            googleCalendar: { ...prev.settings.googleCalendar, connected: false },
          },
        }));
      }
      return;
    }
    const cur = dataRef.current.settings.googleCalendar;
    const nextEmail = googleStatus.userEmail ?? cur.userEmail;
    if (cur.connected && (cur.userEmail ?? undefined) === (nextEmail ?? undefined)) return;
    updateAndPersistData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        googleCalendar: {
          ...prev.settings.googleCalendar,
          connected: true,
          ...(nextEmail ? { userEmail: nextEmail } : {}),
        },
      },
    }));
  }, [googleStatus, updateAndPersistData]);

  return { data, dataRef, isLoaded, updateAndPersistData, commitSpazioData, googleStatus };
}
