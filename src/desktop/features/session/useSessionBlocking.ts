import { tr } from '../../language';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ActiveSessionState, ControlAppData } from '../../types';
import { blockerClient } from '../../services/blockerClient';
import { buildSessionBlockingRequest, sessionBlockingKey } from './sessionBlocking';

interface SessionBlockingOptions {
  isLoaded: boolean;
  activeSession: ActiveSessionState | null;
  activeSessionRef: RefObject<ActiveSessionState | null>;
  dataRef: RefObject<ControlAppData>;
  blockingEnabled: boolean;
  /** Blocking could not be removed after a session, so sites may still be blocked. */
  onStillBlocked: (error: string, retry: () => void) => void;
}

/** Reconciles session restrictions with the main process, which owns enforcement. */
export function useSessionBlocking({ isLoaded, activeSession, activeSessionRef, dataRef, blockingEnabled, onStillBlocked }: SessionBlockingOptions) {
  const [blockingActive, setBlockingActive] = useState(false);
  const [blockingError, setBlockingError] = useState<string | null>(null);
  const lastBlockingErrorRef = useRef<string | null>(null);
  const key = sessionBlockingKey(activeSession, blockingEnabled);

  const reportStillBlocked = useCallback((error: string) => {
    onStillBlocked(error, async () => {
      // A new session owns blocking now; removing it here would switch it off.
      if (activeSessionRef.current) return;
      const stopped = await blockerClient.stopSessionBlocking();
      if (activeSessionRef.current) return;
      setBlockingActive(stopped.active);
      setBlockingError(stopped.error || null);
      if (stopped.error) reportStillBlocked(stopped.error);
    });
  }, [activeSessionRef, onStillBlocked]);

  useEffect(() => {
    if (!isLoaded) return;
    let cancelled = false;
    const session = activeSessionRef.current;
    const request = buildSessionBlockingRequest(
      session,
      dataRef.current.settings.blockingEnabled !== false,
    );
    blockerClient.syncSessionBlocking(request)
      .then((result) => {
        if (cancelled) return;
        setBlockingActive(result.active);
        setBlockingError(result.error || null);
        if (result.error && !session) {
          reportStillBlocked(result.error);
          window.controlAPI?.sendNotification?.(tr("Websites may still be blocked"), `${result.error} Open Control to try again.`).catch(
            () => undefined
          );
        } else if (result.error && result.error !== lastBlockingErrorRef.current) {
          lastBlockingErrorRef.current = result.error;
          window.controlAPI?.sendNotification?.(tr("Blocking needs attention"), result.error).catch(
            () => undefined
          );
        }
        if (!result.error) lastBlockingErrorRef.current = null;
      })
      .catch((err) => {
        if (cancelled) return;
        setBlockingActive(false);
        setBlockingError(err instanceof Error ? err.message : String(err));
      });
    return () => { cancelled = true; };
  }, [isLoaded, key, activeSessionRef, dataRef, reportStillBlocked]);

  const rememberBlockingError = (error?: string) => {
    lastBlockingErrorRef.current = error || null;
  };

  return { blockingActive, blockingError, setBlockingActive, setBlockingError, rememberBlockingError };
}
