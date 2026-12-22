import * as os from 'os';
import * as path from 'path';

/** Platform helpers shared by the main process. */

export const IS_MAC = process.platform === 'darwin';
export const IS_WINDOWS = process.platform === 'win32';

/**
 * Data directory.
 *
 * macOS keeps the existing `~/.control-app` location for backwards
 * compatibility. Windows uses the conventional roaming AppData folder so the
 * app behaves like other Windows desktop apps (and survives profile backups).
 * `CONTROL_DATA_DIR` is an escape hatch for tests/portable setups.
 */
export function resolveDataDir(): string {
  const override = (process.env.CONTROL_DATA_DIR || '').trim();
  if (override) return path.resolve(override);
  if (IS_WINDOWS) {
    const appData =
      (process.env.APPDATA || '').trim() ||
      path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Control');
  }
  return path.join(os.homedir(), '.control-app');
}

export const DATA_DIR = resolveDataDir();

/** Pre-rename data dir, copied once when the new directory is first created. */
export function legacyDataDir(): string {
  return IS_WINDOWS
    ? path.join(os.homedir(), '.control-app')
    : path.join(os.homedir(), '.focus-app');
}

export function dataPath(...parts: string[]): string {
  return path.join(DATA_DIR, ...parts);
}

/** The OS hosts file that implements website blocking. */
export const HOSTS_FILE = IS_WINDOWS
  ? path.join(
      (process.env.SystemRoot || 'C:\\Windows').trim(),
      'System32',
      'drivers',
      'etc',
      'hosts'
    )
  : '/etc/hosts';

/** Human-readable data dir shown in Settings. */
export const DATA_DIR_LABEL = IS_WINDOWS ? '%APPDATA%\\Control' : '~/.control-app';

/** Product label used in generated Markdown and UI copy. */
export const APP_PLATFORM_LABEL = IS_WINDOWS ? 'Windows' : IS_MAC ? 'macOS' : 'desktop';
