import { useEffect, useState } from 'react';
import { ExternalLink, LogOut } from 'lucide-react';
import type { ControlAccountStatus } from '../types';
import { GoogleSignInDisclosure } from './GoogleDisclosure';

const unavailable: ControlAccountStatus = { configured: false, signingIn: false, account: null };

export function AccountSettings({ onOpenGoogleSettings }: { onOpenGoogleSettings: () => void }) {
  const api = window.controlAPI?.account;
  const [status, setStatus] = useState<ControlAccountStatus | null>(null);
  const [action, setAction] = useState<'signIn' | 'signOut' | null>(null);
  const [canceling, setCanceling] = useState(false);

  useEffect(() => {
    if (!api) return;
    let active = true;
    let timer: number | undefined;
    const refresh = async () => {
      const result = await api.getStatus().catch(() => ({ ...unavailable, error: 'Could not load your account.' }));
      if (!active) return;
      setStatus(result);
      if (result.signingIn) timer = window.setTimeout(refresh, 750);
    };
    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [api]);

  async function run(next: 'signIn' | 'signOut') {
    if (!api || !status) return;
    setAction(next);
    const fallback = { ...status, error: 'Could not update your account. Try again.' };
    setStatus(await api[next]().catch(() => fallback));
    setAction(null);
  }

  async function cancel() {
    if (!api) return;
    setCanceling(true);
    await api.cancelSignIn().catch(() => false);
    setCanceling(false);
  }

  const signingIn = action === 'signIn' || status?.signingIn;
  return (
    <section aria-labelledby="control-account-heading" className="settings-panel liquid-glass ui-radius-panel border">
      <h3 id="control-account-heading">Google sign-in</h3>
      {!api ? (
        <p>Sign-in is available in the Control desktop app.</p>
      ) : !status ? (
        <p role="status">Loading account…</p>
      ) : signingIn ? (
        <>
          <p role="status">Finish signing in with Google in your browser.</p>
          <div className="settings-backup-actions">
            <button type="button" className="control-quiet-button" disabled={canceling} onClick={() => void cancel()}>Cancel</button>
          </div>
        </>
      ) : status.account ? (
        <>
          <p className="break-all">Signed in as {status.account.email}</p>
          <div className="settings-backup-actions">
            <button type="button" className="control-quiet-button" disabled={action === 'signOut'} onClick={() => void run('signOut')}>
              <LogOut size={15} aria-hidden="true" /> Sign out
            </button>
          </div>
        </>
      ) : status.configured ? (
        <>
          <p>Sign in with your Google email address. Your tasks, notes, and settings stay on this device.</p>
          <GoogleSignInDisclosure />
          <div className="settings-backup-actions">
            <button type="button" className="task-primary-button" onClick={() => void run('signIn')}>
              Continue with Google <ExternalLink size={14} aria-hidden="true" />
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Add a Google OAuth desktop client in Google integration settings to enable sign-in.</p>
          <div className="settings-backup-actions">
            <button type="button" className="control-quiet-button" onClick={onOpenGoogleSettings}>Open Google settings</button>
          </div>
        </>
      )}
      {status?.error && !signingIn && <p role="alert">{status.error}</p>}
    </section>
  );
}
