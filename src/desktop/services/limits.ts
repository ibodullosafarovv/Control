import { tr } from '../language';
import type { StudyMode } from '../types';

/**
 * Limits shared by the screens and the check that runs before every save, so a
 * value the store would refuse is stopped where it is typed.
 */
export const MAX_MODE_APPS = 200;
export const MAX_MODE_SITES = 500;
export const MAX_APP_NAME = 120;
export const MAX_NOTE_LENGTH = 1_048_576;

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/** A displayed app name. It selects an installed app and is never run as a command. */
export function isAppName(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= MAX_APP_NAME &&
    !CONTROL_CHARS.test(value) && !/[\\/]/.test(value) && !value.startsWith('-');
}

/** The location of a macOS app bundle, as the app picker stores it for allowed apps. */
export function isAppLocation(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 && !CONTROL_CHARS.test(value) &&
    /^\/.+\.app$/i.test(value) && value.slice(1).split('/').every(part => part && part !== '.' && part !== '..');
}

/** One folder name that is valid on macOS and Windows. */
export function isFolderName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 180 && !CONTROL_CHARS.test(value) &&
    !/[\\/:*?"<>|]/.test(value) && !/^[. ]|[. ]$/.test(value) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value);
}

/** Folders Control already uses inside the vault. */
const RESERVED_VAULT_FOLDER = /^(days|templates|notes|control)$/i;

export function isVaultTasksFolder(value: unknown): value is string {
  return value === '' || (isFolderName(value) && !RESERVED_VAULT_FOLDER.test(value));
}

export function vaultFolderProblem(value: string): string | undefined {
  if (isVaultTasksFolder(value)) return undefined;
  if (RESERVED_VAULT_FOLDER.test(value)) return `Control already uses a folder named “${value}”. Choose another name.`;
  if (/[\\/]/.test(value)) return tr("Use one folder name, without slashes.");
  return tr("This folder name can’t be used. Choose another name.");
}

const known = (app: string, location: boolean): boolean => isAppName(app) || (location && isAppLocation(app));

/** Why a mode can't be saved, or undefined when it can. */
export function modeProblem(mode: StudyMode): string | undefined {
  for (const [list, label] of [[mode.blockedApps, 'blocked'], [mode.allowedApps, 'allowed']] as const) {
    if ((list?.length ?? 0) > MAX_MODE_APPS) return `A mode can hold up to ${MAX_MODE_APPS} ${label} apps. Remove ${list!.length - MAX_MODE_APPS} to save.`;
  }
  for (const [list, label] of [[mode.blocklist, 'blocked'], [mode.allowlist, 'allowed']] as const) {
    if ((list?.length ?? 0) > MAX_MODE_SITES) return `A mode can hold up to ${MAX_MODE_SITES} ${label} websites. Remove ${list!.length - MAX_MODE_SITES} to save.`;
  }
  const badApp = mode.blockedApps?.find(app => !known(app, false)) ?? mode.allowedApps?.find(app => !known(app, true));
  return badApp === undefined ? undefined : `“${badApp.slice(0, 60)}” can’t be saved as an app. Remove it to save.`;
}
