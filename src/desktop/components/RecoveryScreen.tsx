import { useState } from 'react';
import type { LoadFailure, StoreHealth } from '../types/storeHealth';
import { THEMES } from '../styles/themes';
import { StoreCopies } from './StoreCopies';
import './StorageRecovery.css';

const EXPLAIN: Record<LoadFailure, { title: string; text: string }> = {
  damaged: { title: 'Control couldn’t open your data', text: 'The data file is damaged. Nothing has been changed or deleted. If Control has copies, they are listed below.' },
  unreadable: { title: 'Control couldn’t read your data', text: 'The file is there, but your computer didn’t let Control open it. This can be temporary, so try again first.' },
  newer: { title: 'This data is from a newer Control', text: 'Update Control to open it. Nothing has been changed. Going back to an older copy leaves out anything newer.' },
  missing: { title: 'Your data file is missing', text: 'Control was used here before, but its data file isn’t in its folder. If Control has copies, they are listed below.' },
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
      setMessage('Control still can’t open your data.');
      setAttempt(count => count + 1);
    } catch {
      setMessage('Control still can’t open your data.');
    } finally {
      setBusy(false);
    }
  };

  const startEmpty = async () => {
    if (!confirm('Start with an empty Control?\n\nYour current files are kept in the copies folder, so you can still go back to them later.')) return;
    setBusy(true);
    try {
      const result = await window.controlAPI!.startEmpty!();
      if (result.success) return onReload();
      setMessage(result.error);
    } catch {
      setMessage('Control could not start empty. Your files were not changed.');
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
          <button type="button" className="task-primary-button" disabled={busy} onClick={() => void tryAgain()}>Try again</button>
          <button type="button" className="control-quiet-button" onClick={() => void window.controlAPI?.openBackupFolder()}>Open copies folder</button>
        </div>
        {message && <p role="alert" className="store-copies-error">{message}</p>}
        <h2>Copies you can go back to</h2>
        <StoreCopies key={attempt} onRestored={onReload} />
        <p className="recovery-empty">
          <button type="button" className="control-quiet-button" disabled={busy} onClick={() => void startEmpty()}>Start empty</button>
          <span>Use this only if none of the copies help.</span>
        </p>
      </div>
    </main>
  );
}
