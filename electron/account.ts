import { mkdirSync, rmSync } from 'node:fs';
import { shell } from 'electron';
import { resolveClientConfig } from './google/credentials';
import { OAuthError, OAuthFlow } from './google/oauth';
import { controlAccount } from './ipcModels';
import { DATA_DIR, dataPath } from './platform';
import { atomicText, readText } from './safeFiles';
import { validatedHandle } from './validatedIpc';
import type { ControlAccountStatus } from '../src/types';

const accountFile = dataPath('control-account.json');
const getClientConfig = () => resolveClientConfig().config;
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
    const saved: unknown = JSON.parse(readText(accountFile, 4096));
    if (controlAccount(saved)) return { ...status, account: saved };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return status;
  }
  return { ...status, error: 'Control could not read the saved account.' };
}

async function signIn(): Promise<ControlAccountStatus> {
  const current = getStatus();
  if (current.signingIn || current.account) return current;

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
    mkdirSync(DATA_DIR, { recursive: true });
    atomicText(accountFile, JSON.stringify(identity));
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
