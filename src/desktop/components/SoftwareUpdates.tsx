import { language, tr } from '../language';
import { formatDayTime } from '../services/formatDate';
import { useEffect, useState } from 'react';
import type { SoftwareUpdateStatus } from '../types/softwareUpdates';
import type { IpcActionResult } from '../types';

function updateMessage(status: SoftwareUpdateStatus, focusSessionActive: boolean): string {
  switch (status.phase) {
    case 'unavailable': return tr("Automatic updates are unavailable in this build.");
    case 'idle': return tr("Control checks for updates automatically.");
    case 'checking': return tr("Checking for updates…");
    case 'current': return tr("Control is up to date.");
    case 'downloading': return language === 'ru' ? `Загрузка версии ${status.target}…` : `Downloading version ${status.target}…`;
    case 'ready': return focusSessionActive
      ? language === 'ru' ? `Версия ${status.target} готова. Завершите сеанс перед перезапуском.` : `Version ${status.target} is ready. Finish your focus session before restarting.`
      : language === 'ru' ? `Версия ${status.target} готова к установке.` : `Version ${status.target} is ready to install.`;
    case 'installing': return tr("Preparing to restart…");
    case 'error': return status.message;
  }
}

export function SoftwareUpdatesPanel({ status, focusSessionActive, check, restart, error }: {
  status: SoftwareUpdateStatus;
  focusSessionActive: boolean;
  check: () => void;
  restart: () => void;
  error?: string;
}) {
  const busy = status.phase === 'checking' || status.phase === 'downloading' || status.phase === 'installing';
  return (
    <section className="settings-panel liquid-glass ui-radius-panel border" aria-labelledby="software-updates-heading">
      <h3 id="software-updates-heading">{tr("Software Updates")}</h3>
      <div className="settings-row">
        <span>
          <strong>{status.version ? `Control ${status.version}` : 'Control'}</strong>
          <small role="status">{updateMessage(status, focusSessionActive)}</small>
          <small>{tr("Last checked:")} {status.lastCheck === null ? tr("Never") : formatDayTime(status.lastCheck)}</small>
        </span>
        {status.phase === 'ready' ? (
          <button type="button" className="task-primary-button" disabled={focusSessionActive} onClick={restart}>
            {tr("Restart to Install")}
          </button>
        ) : status.phase !== 'unavailable' && (
          <button type="button" className="control-quiet-button" disabled={busy} onClick={check}>
            {status.phase === 'error' ? tr("Try Again") : tr("Check for Updates")}
          </button>
        )}
      </div>
      {status.phase === 'downloading' && (
        <progress className="w-full" aria-label={tr("Update download progress")} max={100} value={status.percent} />
      )}
      {error && <p className="settings-backup-note" role="alert">{error}</p>}
    </section>
  );
}

export default function SoftwareUpdates({ focusSessionActive }: { focusSessionActive: boolean }) {
  const [status, setStatus] = useState<SoftwareUpdateStatus | null>(null);
  const [error, setError] = useState('');
  const api = window.controlAPI;
  useEffect(() => {
    if (!api?.getSoftwareUpdateStatus) return;
    let acceptSnapshot = true;
    const unsubscribe = api.onSoftwareUpdateStatus(next => {
      acceptSnapshot = false;
      setStatus(next);
      setError('');
    });
    void api.getSoftwareUpdateStatus().then(next => {
      if (acceptSnapshot) setStatus(next);
    }).catch(() => {
      if (acceptSnapshot) setStatus({ phase: 'error', version: '', lastCheck: null, message: tr("Update status is unavailable.") });
    });
    return () => { acceptSnapshot = false; unsubscribe(); };
  }, [api]);

  if (!api?.getSoftwareUpdateStatus || !status) return null;
  const run = (action: () => Promise<IpcActionResult>) => {
    setError('');
    void action().then(result => {
      if (!result.success) setError(result.error);
    }).catch(() => setError(tr("Control couldn’t complete that request. Try again.")));
  };
  return <SoftwareUpdatesPanel status={status} focusSessionActive={focusSessionActive} error={error}
    check={() => run(api.checkForSoftwareUpdates)} restart={() => run(api.restartForSoftwareUpdate)} />;
}
