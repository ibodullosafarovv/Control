import { useState } from 'react';

export type ModeView = 'grid' | 'list';

/** Shared grid/list preference for pickers and libraries. Defaults to grid. */
export function useModeViewPref(storageKey = 'control-mode-view'): [ModeView, (v: ModeView) => void] {
  const legacyKey = 'focus-mode-view';
  const [view, setView] = useState<ModeView>(() => {
    try {
      const raw = localStorage.getItem(storageKey) ||
        (storageKey === 'control-mode-view' ? localStorage.getItem(legacyKey) : null);
      return raw === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const set = (nextView: ModeView) => {
    setView(nextView);
    try {
      localStorage.setItem(storageKey, nextView);
    } catch {
      // Private browsing may reject local storage; retain the in-memory choice.
    }
  };
  return [view, set];
}
