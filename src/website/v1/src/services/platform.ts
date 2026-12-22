/**
 * Renderer-side platform detection.
 *
 * The preload bridge exposes Electron's `process.platform`; fall back to the
 * user agent when the UI is opened in a plain browser (Vite dev without
 * Electron) or in tests.
 */
function detectPlatform(): string {
  try {
    const fromBridge =
      typeof window !== 'undefined' ? window.controlAPI?.platform : undefined;
    if (fromBridge) return fromBridge;
  } catch {
    /* ignore */
  }
  if (typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent)) {
    return 'win32';
  }
  if (typeof navigator !== 'undefined' && /mac/i.test(navigator.userAgent)) {
    return 'darwin';
  }
  return 'linux';
}

export const PLATFORM = detectPlatform();
export const IS_MAC = PLATFORM === 'darwin';
export const IS_WINDOWS = PLATFORM === 'win32';

/** Human-readable platform name for settings copy. */
export const PLATFORM_NAME = IS_MAC ? 'macOS' : IS_WINDOWS ? 'Windows' : 'Linux';

/** Data directory shown in settings/help text. */
export const DATA_DIR_LABEL = IS_WINDOWS ? '%APPDATA%\\Control' : '~/.control-app';

/** Path label for a file inside the data directory. */
export function dataFileLabel(fileName: string): string {
  return IS_WINDOWS ? `${DATA_DIR_LABEL}\\${fileName}` : `${DATA_DIR_LABEL}/${fileName}`;
}

/** Modifier glyph used in shortcut hints: ⌘ on macOS, Ctrl elsewhere. */
export const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl';

/** `⌘K` on macOS, `Ctrl+K` on Windows/Linux. */
export function shortcutLabel(key: string): string {
  return IS_MAC ? `⌘${key}` : `Ctrl+${key}`;
}

/** Optional hosts-file hint shown in the UI. */
export const HOSTS_LABEL = IS_WINDOWS
  ? '%SystemRoot%\\System32\\drivers\\etc\\hosts'
  : '/etc/hosts';
