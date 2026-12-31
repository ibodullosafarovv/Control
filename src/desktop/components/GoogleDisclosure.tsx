import { tr } from '../language';
import { useState } from 'react';

type LegalDocument = 'privacy' | 'terms';

export const LIMITED_USE_STATEMENT =
  ("Control’s use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.");

/** Opens a published legal page through the main process (fixed URLs, no renderer-supplied links). */
export function LegalLinks({ className = 'settings-backup-actions' }: { className?: string }) {
  const [failed, setFailed] = useState(false);
  const open = async (doc: LegalDocument) => {
    const opened = await window.controlAPI?.legal?.open(doc).catch(() => false);
    setFailed(opened !== true);
  };
  return (
    <>
      <div className={className}>
        <button type="button" className="control-quiet-button" onClick={() => void open('privacy')}>{tr("Privacy Policy")}</button>
        <button type="button" className="control-quiet-button" onClick={() => void open('terms')}>{tr("Terms of Service")}</button>
      </div>
      {failed && (
        <p className="settings-backup-note" role="status">
          {tr("Could not open the page. Visit control.ibodullo.dev/privacy or control.ibodullo.dev/terms in your browser.")}
        </p>
      )}
    </>
  );
}

/** Shown immediately before the Google Calendar and Tasks consent request. */
export function GoogleSyncDisclosure() {
  return (
    <section aria-label={tr("What Control accesses in your Google account")} className="settings-backup-note" data-google-disclosure="sync">
      <p>
        <strong>{tr("Before you connect.")}</strong> {tr("Control will ask Google for permission to see your calendar list; read, create, change and delete events on the calendar you choose for sync (titles, times, descriptions and locations); read and change the Google Tasks lists you choose (titles, notes, due dates and completion); and see your Google account ID and email address.")}
      </p>
      <p>
        {tr("Control uses this information only to show your events and tasks in Control and to keep changes in sync with Google. It is stored encrypted on this device and sent only between this device and Google. It is not shared with anyone, used for advertising, or used to train AI models.")}
      </p>
      <p>{tr(LIMITED_USE_STATEMENT)}</p>
      <LegalLinks />
    </section>
  );
}

/** Shown immediately before the Control account sign-in request. */
export function GoogleSignInDisclosure() {
  return (
    <section aria-label={tr("What Control accesses when you sign in")} className="settings-backup-note" data-google-disclosure="sign-in">
      <p>
        <strong>{tr("Before you continue.")}</strong> {tr("Control will ask Google only for your account ID and email address. It keeps them on this device to identify your Control account and discards Google’s access token right after sign-in. Sign-in does not give Control access to your calendar or tasks, and the information is not shared with anyone.")}
      </p>
      <p>{tr(LIMITED_USE_STATEMENT)}</p>
      <LegalLinks />
    </section>
  );
}
