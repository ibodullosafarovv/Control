import { mkdirSync, rmSync } from 'node:fs';
import { shell } from 'electron';
import { resolveClientConfig } from './google/credentials';
import { OAuthError, OAuthFlow } from './google/oauth';
import { controlAccount } from './ipcModels';
import { DATA_DIR, dataPath } from './platform';
import { atomicText, readText } from './safeFiles';
import { open, seal } from './secureJson';
import { makeSafeStorageCipher } from './secureStorage';
import { validatedHandle } from './validatedIpc';
import type { ControlAccountStatus } from '../../src/desktop/types';

const accountFile = dataPath('control-account.json');
const getClientConfig = () => resolveClientConfig().config;
/** The saved Google identity is Google user data: stored encrypted, never in plaintext. */
const cipher = makeSafeStorageCipher();
const oauth = new OAuthFlow({
  getClientConfig,
  identityOnly: true,
  openUrl: url => shell.openExternal(url),
});

function getStatus(): ControlAccountStatus {
  const status: ControlAccountStatus = {
    configured: !!getClientConfig(),
    signingIn: oauth.inProgress,
    account: null,
  };
  try {
    const opened = open(cipher, readText(accountFile, 8192));
    if (opened.status === 'locked') {
      return { ...status, error: 'Control cannot unlock your saved account because the operating system cannot decrypt it.' };
    }
    if ((opened.status === 'ok' || opened.status === 'plain') && controlAccount(opened.value)) {
      if (opened.status === 'plain') {
        const sealed = seal(cipher, opened.value);
        if (!sealed) {
          return { ...status, error: 'Control cannot migrate your saved account until the operating system can encrypt it.' };
        }
        atomicText(accountFile, sealed);
      }
      return { ...status, account: opened.value };
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return status;
  }
  return { ...status, error: 'Control could not read the saved account.' };
}

async function signIn(): Promise<ControlAccountStatus> {
  const current = getStatus();
  if (current.signingIn || current.account || current.error) return current;

  let identity: unknown;
  try {
    const { tokens, email } = await oauth.authorize();
    identity = { provider: 'google', subject: tokens.accountId, email };
  } catch (err) {
    if (err instanceof OAuthError && err.code === 'auth_cancelled') return getStatus();
    const error = err instanceof OAuthError ? err.message : 'Could not reach Google. Try again.';
    return { ...getStatus(), error };
  }

  if (!controlAccount(identity)) {
    return { ...getStatus(), error: 'Google did not return a valid account.' };
  }
  try {
    // The identity is local app state. Provider tokens are discarded after sign-in.
    const sealed = seal(cipher, identity);
    if (!sealed) return { ...getStatus(), error: 'Control only saves your sign-in when the operating system can encrypt it.' };
    mkdirSync(DATA_DIR, { recursive: true });
    atomicText(accountFile, sealed);
  } catch {
    return { ...getStatus(), error: 'Control could not save the account on this device.' };
  }
  return getStatus();
}

function signOut(): ControlAccountStatus {
  if (oauth.inProgress) return getStatus();
  try {
    rmSync(accountFile, { force: true });
  } catch {
    return { ...getStatus(), error: 'Control could not remove the account from this device.' };
  }
  return getStatus();
}

export function cancelAccountSignIn(): boolean {
  oauth.cancel();
  return true;
}

export function registerAccountIpc(): void {
  validatedHandle('control:account:getStatus', getStatus);
  validatedHandle('control:account:signIn', signIn);
  validatedHandle('control:account:cancelSignIn', cancelAccountSignIn);
  validatedHandle('control:account:signOut', signOut);
}
