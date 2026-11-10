import { readText, atomicText } from '../safeFiles';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Sanitized diagnostics log (~/.control-app/google-sync/diagnostics.log).
 *
 * Records sync/connect events with error codes and messages so a failing
 * setup can be diagnosed from the log alone. NEVER writes tokens, secrets,
 * authorization codes or credential values — everything is redacted both on
 * write and on read (defense in depth). This module has no `electron` import
 * so it stays unit-testable; service.ts calls into it.
 */

const MAX_BYTES = 200 * 1024;

export function diagLogPath(dataDir: string): string {
  return path.join(dataDir, 'google-sync', 'diagnostics.log');
}

/** Strip anything credential-shaped before it can reach the log. */
export function redactSecrets(text: string): string {
  return text
    .replace(/client_secret=[^&\s'"]+/gi, 'client_secret=***')
    .replace(/refresh_token=[^&\s'"]+/gi, 'refresh_token=***')
    .replace(/([?&]code=)[^&\s'"]+/gi, '$1***')
    .replace(/("access_token"\s*:\s*")[^"]+/gi, '$1***')
    .replace(/('access_token'\s*:\s*')[^']+/gi, '$1***');
}

export function appendDiagLine(dataDir: string, event: string, detail = ''): void {
  try {
    const file = diagLogPath(dataDir);
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const line = `[${new Date().toISOString()}] ${event}${detail ? ` ${redactSecrets(detail)}` : ''}\n`;
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) return;
    const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_WRONLY | fs.constants.O_APPEND |
      (fs.constants.O_NOFOLLOW || 0) | fs.constants.O_NONBLOCK, 0o600);
    try { fs.writeSync(fd, line.slice(0, 2000)); } finally { fs.closeSync(fd); }
    if (fs.statSync(file).size > MAX_BYTES) {
      // Keep the newest half; may cut mid-line at the boundary (cosmetic only).
      const content = readText(file, MAX_BYTES + 8000);
      atomicText(file, content.slice(-Math.floor(MAX_BYTES / 2)));
    }
  } catch {
    /* diagnostics must never break sync */
  }
}

export function readDiagTail(dataDir: string, maxLines = 200): string {
  try {
    const file = diagLogPath(dataDir);
    if (!fs.existsSync(file)) return '(no diagnostics recorded yet)';
    const tail = readText(file, MAX_BYTES + 8000).split('\n').slice(-maxLines).join('\n');
    return redactSecrets(tail);
  } catch {
    return '(unreadable diagnostics log)';
  }
}
