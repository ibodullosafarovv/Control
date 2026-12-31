import { tr } from '../language';
import { useEffect, useState, type ReactNode } from 'react';
import type { ThemeColors } from '../styles/themes';
import { formatDayTime } from '../services/formatDate';
import { nameRecords, refreshStoreHealth, saveProblemText, useStoreHealth } from '../services/storeHealth';
import { StoreCopies } from './StoreCopies';
import './StorageRecovery.css';

interface StorageBannerProps {
  theme: ThemeColors;
  /** Set when sync stopped because most linked Planner items vanished at once. */
  massDeletion?: string;
  onRetry: () => void;
  onSaveCopy: () => void;
  onOpenModes: () => void;
  onReload: () => void;
}

/** Messages about saving and recovery. They stay until the cause is dealt with. */
export function StorageBanner({ theme, massDeletion, onRetry, onSaveCopy, onOpenModes, onReload }: StorageBannerProps) {
  const { problem, health } = useStoreHealth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCopies, setShowCopies] = useState(false);
  const [earlierDismissed, setEarlierDismissed] = useState(false);
  const recovery = health?.recovery;
  // The window opens before the first health message can reach it.
  useEffect(() => { void refreshStoreHealth(); }, []);

  const run = async (action: () => Promise<{ success: true } | { success: false; error: string }> | undefined) => {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (result && !result.success) setError(result.error);
      else setShowCopies(false);
    } catch {
      setError(tr("That didn’t work. Try again in a moment."));
    } finally {
      setBusy(false);
      void refreshStoreHealth();
    }
  };
  const restored = () => { setShowCopies(false); onReload(); void refreshStoreHealth(); };
  const copiesButton = <button type="button" className="control-quiet-button" aria-expanded={showCopies} onClick={() => setShowCopies(open => !open)}>{showCopies ? tr("Hide copies") : tr("Show copies")}</button>;

  const rows: ReactNode[] = [];
  if (problem) {
    const { title, detail } = saveProblemText(problem);
    rows.push(
      <div key="save" role="alert" className="storage-banner-row" data-tone="danger">
        <p><strong>{title}</strong> {detail}</p>
        <span>
          {problem.records?.some(record => record.kind === 'mode') && <button type="button" className="control-quiet-button" onClick={onOpenModes}>{tr("Open Modes")}</button>}
          {problem.reason !== 'invalid' && <button type="button" className="control-quiet-button" onClick={onRetry}>{tr("Try again")}</button>}
          <button type="button" className="control-quiet-button" onClick={onSaveCopy}>{tr("Save a copy")}</button>
        </span>
      </div>
    );
  }
  if (recovery) {
    const text = recovery.reason === 'empty'
      ? tr("Control started empty. Your earlier files are kept as copies.")
      : recovery.reason === 'restored'
        ? `Control went back to the copy${recovery.from ? ` from ${formatDayTime(new Date(recovery.from).getTime())}` : ''}.${recovery.count ? ` ${recovery.count} damaged ${recovery.count === 1 ? tr("item was") : tr("items were")} left out.` : ''}`
        : `Control left out ${nameRecords(recovery.records, recovery.count)} because the saved data was damaged. Everything else is here, and the original file is kept.`;
    rows.push(
      <div key="recovery" role="status" className="storage-banner-row">
        <p><strong>{tr("Check your data.")}</strong> {text} {tr("Google and Obsidian sync and automatic sessions are paused until you continue.")}</p>
        <span>
          {copiesButton}
          <button type="button" className="task-primary-button" disabled={busy} onClick={() => void run(() => window.controlAPI?.confirmRecovery?.())}>{tr("Looks right, continue")}</button>
        </span>
      </div>
    );
  } else if (health?.earlierFile && !earlierDismissed) {
    rows.push(
      <div key="earlier" role="status" className="storage-banner-row">
        <p><strong>{tr("Is something missing?")}</strong> {tr("An older version of Control set your data aside after a problem. You can bring it back.")}</p>
        <span>{copiesButton}<button type="button" className="control-quiet-button" onClick={() => setEarlierDismissed(true)}>{tr("Not now")}</button></span>
      </div>
    );
  }
  if (massDeletion && !recovery) {
    const resolve = (deleteInGoogle: boolean) => void run(() => window.controlAPI?.googleCalendar?.resolveRemovals?.(deleteInGoogle));
    rows.push(
      <div key="mass" role="alert" className="storage-banner-row" data-tone="danger">
        <p><strong>{tr("Delete these in Google too?")}</strong> {massDeletion}</p>
        <span>
          <button type="button" className="control-quiet-button" disabled={busy} onClick={() => resolve(true)}>{tr("Delete in Google")}</button>
          <button type="button" className="task-primary-button" disabled={busy} onClick={() => resolve(false)}>{tr("Bring them back")}</button>
        </span>
      </div>
    );
  }
  if (!rows.length) return null;
  return (
    <section className="storage-banner" aria-label={tr("Saving and recovery")} style={{ backgroundColor: theme.bgCard, borderColor: theme.border }}>
      {rows}
      {error && <p role="alert" className="store-copies-error">{error}</p>}
      {showCopies && <StoreCopies onRestored={restored} />}
    </section>
  );
}
