import { useEffect, useRef, useState } from 'react';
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
}

/** Reconciles session restrictions with the main process, which owns enforcement. */
export function useSessionBlocking({ isLoaded, activeSession, activeSessionRef, dataRef, blockingEnabled }: SessionBlockingOptions) {
  const [blockingActive, setBlockingActive] = useState(false);
  const [blockingError, setBlockingError] = useState<string | null>(null);
  const lastBlockingErrorRef = useRef<string | null>(null);
  const key = sessionBlockingKey(activeSession, blockingEnabled);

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
        if (session && result.error && result.error !== lastBlockingErrorRef.current) {
          lastBlockingErrorRef.current = result.error;
          window.controlAPI?.sendNotification?.('Blocking needs attention', result.error).catch(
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
  }, [isLoaded, key, activeSessionRef, dataRef]);

  const rememberBlockingError = (error?: string) => {
    lastBlockingErrorRef.current = error || null;
  };

  return { blockingActive, blockingError, setBlockingActive, setBlockingError, rememberBlockingError };
}
