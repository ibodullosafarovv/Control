import type { BrowserWindow, Dialog } from 'electron';
import type { LocalStore } from './store';
import { atomicText } from './safeFiles';

const CHOICES = ['Try Again', 'Save a Copy…', 'Quit Anyway', 'Cancel'] as const;

function explain(problem: NonNullable<LocalStore['problem']>): string {
  switch (problem.reason) {
    case 'full': return 'Your disk is full.';
    case 'denied': return 'Control is not allowed to write to its data folder.';
    case 'size': return 'Your data is larger than Control can save.';
    case 'invalid': return `Everything else is saved. ${problem.records?.length === 1 ? 'One item' : 'Some items'} could not be saved as entered.`;
    default: return 'Control could not write to its data folder.';
  }
}

/** True when it is safe, or the person chose, to quit. Asks only if something is not on disk. */
export async function confirmUnsaved(
  store: Pick<LocalStore, 'flush' | 'problem' | 'exportSnapshot'>,
  window: BrowserWindow | null,
  dialog: Pick<Dialog, 'showMessageBox' | 'showSaveDialog'>,
): Promise<boolean> {
  for (;;) {
    store.flush();
    const problem = store.problem;
    // A workspace that never opened has no new changes to lose.
    if (!problem || problem.reason === 'blocked') return true;
    const options = {
      type: 'warning' as const, buttons: [...CHOICES], defaultId: 0, cancelId: 3, noLink: true,
      message: 'Some changes aren’t saved', detail: `${explain(problem)} If you quit now, those changes will be lost.`,
    };
    const parent = window && !window.isDestroyed() ? window : null;
    const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
    if (response === 2) return true;
    if (response === 3) return false;
    if (response !== 1) continue;
    const target = { defaultPath: `control-backup-${new Date().toISOString().slice(0, 10)}.json` };
    const { filePath } = await (parent ? dialog.showSaveDialog(parent, target) : dialog.showSaveDialog(target));
    if (!filePath) continue;
    try {
      atomicText(filePath, store.exportSnapshot(), true);
      return true;
    } catch (error) {
      console.warn('Could not save a copy of the unsaved changes:', error);
    }
  }
}
