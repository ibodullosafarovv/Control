import { tr } from '../language';
import { useState } from 'react';
import type { LoadFailure, StoreHealth } from '../types/storeHealth';
import { THEMES } from '../styles/themes';
import { StoreCopies } from './StoreCopies';
import './StorageRecovery.css';

const EXPLAIN: Record<LoadFailure, { title: string; text: string }> = {
  damaged: { title: tr("Control couldn’t open your data"), text: tr("The data file is damaged. Nothing has been changed or deleted. If Control has copies, they are listed below.") },
  unreadable: { title: tr("Control couldn’t read your data"), text: tr("The file is there, but your computer didn’t let Control open it. This can be temporary, so try again first.") },
  newer: { title: tr("This data is from a newer Control"), text: tr("Update Control to open it. Nothing has been changed. Going back to an older copy leaves out anything newer.") },
  missing: { title: tr("Your data file is missing"), text: tr("Control was used here before, but its data file isn’t in its folder. If Control has copies, they are listed below.") },
};

/** Shown instead of the app when saved data exists but can't be opened. */
export function RecoveryScreen({ health, onReload }: { health: StoreHealth; onReload: () => void }) {
  const [failure, setFailure] = useState<LoadFailure>(health.failure ?? 'unreadable');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const theme = THEMES[matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'];
  const { title, text } = EXPLAIN[failure];

  const tryAgain = async () => {
    setBusy(true);
    setMessage('');
    try {
      const next = await window.controlAPI?.retryLoad?.();
      if (next && next.outcome !== 'failed') return onReload();
      if (next?.failure) setFailure(next.failure);
      setMessage(tr("Control still can’t open your data."));
      setAttempt(count => count + 1);
    } catch {
      setMessage(tr("Control still can’t open your data."));
    } finally {
      setBusy(false);
    }
  };

  const startEmpty = async () => {
    if (!confirm(tr("Start with an empty Control?\n\nYour current files are kept in the copies folder, so you can still go back to them later."))) return;
    setBusy(true);
    try {
      const result = await window.controlAPI!.startEmpty!();
      if (result.success) return onReload();
      setMessage(result.error);
    } catch {
      setMessage(tr("Control could not start empty. Your files were not changed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="recovery-screen" style={{
      backgroundColor: theme.bgPrimary, color: theme.textPrimary, colorScheme: theme.isDark ? 'dark' : 'light',
      '--control-border': theme.border, '--control-secondary': theme.textSecondary, '--control-accent': theme.accent,
      '--control-on-accent': theme.accentText, '--control-accent-hover': theme.accentHover, '--recovery-card': theme.bgCard, '--control-danger': theme.danger,
    } as React.CSSProperties}>
      <div className="recovery-card">
        <h1>{title}</h1>
        <p>{text}</p>
        <div className="recovery-actions">
          <button type="button" className="task-primary-button" disabled={busy} onClick={() => void tryAgain()}>{tr("Try again")}</button>
          <button type="button" className="control-quiet-button" onClick={() => void window.controlAPI?.openBackupFolder()}>{tr("Open copies folder")}</button>
        </div>
        {message && <p role="alert" className="store-copies-error">{message}</p>}
        <h2>{tr("Copies you can go back to")}</h2>
        <StoreCopies key={attempt} onRestored={onReload} />
        <p className="recovery-empty">
          <button type="button" className="control-quiet-button" disabled={busy} onClick={() => void startEmpty()}>{tr("Start empty")}</button>
          <span>{tr("Use this only if none of the copies help.")}</span>
        </p>
      </div>
    </main>
  );
}
