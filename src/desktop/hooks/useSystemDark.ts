import { useSyncExternalStore } from 'react';

const query = '(prefers-color-scheme: dark)';

function subscribe(listener: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

/** Whether the computer is in its dark appearance right now. */
export const useSystemDark = () => useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
