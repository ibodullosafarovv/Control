import { createContext, useContext, useSyncExternalStore } from 'react';

export const ReducedMotionContext = createContext(false);

const motionQuery = '(prefers-reduced-motion: reduce)';

function subscribeToMotion(listener: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

function prefersReducedMotion() {
  return window.matchMedia(motionQuery).matches;
}

export function useReducedMotion() {
  const appPreference = useContext(ReducedMotionContext);
  const systemPreference = useSyncExternalStore(subscribeToMotion, prefersReducedMotion, () => false);
  return appPreference || systemPreference;
}
