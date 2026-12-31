import { tr } from '../language';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BlockerHelperStatus } from '../types';
import { IS_MAC, IS_WINDOWS } from '../services/platform';
import { installWebsiteBlocking, readWebsiteBlockingStatus } from '../features/blocking/setup';
import './WebsiteBlockingSetup.css';

export function WebsiteBlockingSetup() {
  const [status, setStatus] = useState<BlockerHelperStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(IS_MAC);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await readWebsiteBlockingStatus(window.controlAPI));
      setError('');
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : tr("Could not check website blocking setup."));
    } finally { setChecking(false); }
  }, []);

  useEffect(() => {
    if (!IS_MAC) return;
    void refresh();
    const onFocus = () => { if (!busyRef.current) void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const setup = async () => {
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await installWebsiteBlocking(window.controlAPI);
      setStatus(result.status);
      setError(result.error || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("Setup failed. Please try again."));
      setStatus(null);
    } finally { busyRef.current = false; setBusy(false); }
  };

  if (!IS_MAC) return <div className="website-setup"><div><strong>{tr("Website blocking")}</strong><p>{IS_WINDOWS ? tr("Windows asks for administrator approval when website blocking changes.") : tr("Website blocking setup is available in the desktop app.")}</p></div></div>;
  const description = checking ? tr("Checking setup…") : status?.ready ? tr("Ready for focus sessions.") : status?.outdated ? tr("A safety update needs your Mac password once. Websites are not blocked until you approve it.") : status?.installed ? tr("Setup needs to be repaired before websites can be blocked.") : status ? tr("Approve once to block websites during focus sessions.") : tr("Setup status is unavailable.");
  return <div className="website-setup">
    <div><strong>{tr("Website blocking")}</strong><p role="status">{description}</p>{error && <p className="website-setup-error" role="alert">{error}</p>}</div>
    {(!status?.ready || checking) && <button type="button" className="website-setup-button" disabled={busy || checking} onClick={setup}>{busy ? tr("Setting up…") : status?.outdated && !error ? tr("Update") : error || status?.installed ? tr("Try again") : tr("Set up")}</button>}
  </div>;
}
